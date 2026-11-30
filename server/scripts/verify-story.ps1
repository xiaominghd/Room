# 后端逻辑验收：一条命令跑完一个 21 天的故事
#
# 用法（在仓库根目录）：
#   powershell -ExecutionPolicy Bypass -File server/scripts/verify-story.ps1
#
# 它会：注册一个测试账号 → 造几天前的一天 → 走「留 / 取消留 / 到期删除」→
#       走一遍「关门 / 发消息被拒 / 带卡开门」→ 最后把期望和实际并排打出来。
# 不改你的真实数据：所有测试数据都属于一个专用房间，跑完会清理。

$ErrorActionPreference = 'Stop'
$api = if ($env:API_BASE) { $env:API_BASE } else { 'http://127.0.0.1:8080' }
$docker = "C:\Program Files\Docker\Docker\resources\bin\docker.exe"
$phone = '13600000099'

$rows = @()
function Check($name, $expected, $actual) {
  $ok = "$expected" -eq "$actual"
  $script:rows += [pscustomobject]@{
    '检查' = $name
    '期望' = $expected
    '实际' = $actual
    '结论' = if ($ok) { '✓' } else { '✗' }
  }
}
function Sql($q) {
  & $docker exec room-db psql -U room -d room -t -A -c $q 2>&1 | Out-String
}

Write-Host '== 0. 准备：注册一个测试账号 ==' -ForegroundColor Cyan
try {
  $reg = Invoke-RestMethod -Method Post -Uri "$api/v1/auth/register" -ContentType 'application/json' `
    -Body (@{ phone = $phone; password = '12345678' } | ConvertTo-Json -Compress)
} catch {
  # 已经注册过就登录
  $reg = Invoke-RestMethod -Method Post -Uri "$api/v1/auth/login" -ContentType 'application/json' `
    -Body (@{ phone = $phone; password = '12345678' } | ConvertTo-Json -Compress)
}
$h = @{ authorization = "Bearer $($reg.token)" }
$state = Invoke-RestMethod -Uri "$api/v1/room/state" -Headers $h
$room = $state.room.id
Write-Host ("   房间 " + $room + " / 房间码 " + $state.room.joinCode)

# 清掉上一次跑剩下的数据
Sql "delete from day_marks where day_id in (select id from days where room_id='$room');" | Out-Null
Sql "delete from day_cards where day_id in (select id from days where room_id='$room');" | Out-Null
Sql "delete from day_keeps where day_id in (select id from days where room_id='$room');" | Out-Null
Sql "delete from day_moments where day_id in (select id from days where room_id='$room');" | Out-Null
Sql "delete from messages where room_id='$room';" | Out-Null
Sql "delete from days where room_id='$room';" | Out-Null
Sql "delete from door_closures where room_id='$room';" | Out-Null

$today = $state.today
$d21 = ([datetime]$today).AddDays(-21).ToString('yyyy-MM-dd')
$d10 = ([datetime]$today).AddDays(-10).ToString('yyyy-MM-dd')

Write-Host "`n== 1. 造一个 21 天前的日子（$d21），三条消息 ==" -ForegroundColor Cyan
Sql "insert into days (room_id, day) values ('$room', '$d21');" | Out-Null
$day21 = (Sql "select id from days where room_id='$room' and day='$d21';").Trim()
foreach ($i in 1..3) {
  $q1 = "insert into messages (room_id, day_id, seq, sender_id, kind, body, client_id) select '$room', $day21, $i, u.id, 'text', '第 $i 句话', 'story-$d21-$i' from users u where u.room_id='$room' limit 1;"
  Sql $q1 | Out-Null
}
$before = (Sql "select count(*) from messages where day_id=$day21 and kind<>'card';").Trim()
Check '21 天前的原文存在' '3' $before

Write-Host "`n== 2. 第 21 天了，还能不能留？==" -ForegroundColor Cyan
$day = Invoke-RestMethod -Uri "$api/v1/days/$d21" -Headers $h
Check '接口算出的天数' '21' $day.age
Check '还能不能留' 'False' $day.canKeep
try {
  Invoke-RestMethod -Method Post -Uri "$api/v1/days/$d21/keep" -Headers $h -ErrorAction Stop | Out-Null
  Check '第 21 天留一天' '被拒绝' '竟然允许了'
} catch {
  $code = ($_.ErrorDetails.Message | ConvertFrom-Json).error.code
  Check '第 21 天留一天' 'window_closed' $code
}

Write-Host "`n== 3. 跑一次「第 21 天」任务（定型 + 删原文）==" -ForegroundColor Cyan
Sql "select purge_day($day21, '那天很短。');" | Out-Null
$after = (Sql "select count(*) from messages where day_id=$day21 and kind<>'card';").Trim()
Check '原文被删干净' '0' $after
$rev = (Sql "select rev from day_cards where day_id=$day21;").Trim()
Check '留下了第 21 版日记' '21' $rev
$day = Invoke-RestMethod -Uri "$api/v1/days/$d21" -Headers $h
Check '接口能读到这篇日记' '21' $day.card.rev
Check '日记文字' '那天很短。' $day.card.text

Write-Host "`n== 4. 10 天前的日子：留 → 取消 → 再留 ==" -ForegroundColor Cyan
Sql "insert into days (room_id, day) values ('$room', '$d10');" | Out-Null
$day10 = (Sql "select id from days where room_id='$room' and day='$d10';").Trim()
$q2 = "insert into messages (room_id, day_id, seq, sender_id, kind, body, client_id) select '$room', $day10, 50, u.id, 'text', '十天前的一句话', 'story-$d10-1' from users u where u.room_id='$room' limit 1;"
Sql $q2 | Out-Null

$d = Invoke-RestMethod -Uri "$api/v1/days/$d10" -Headers $h
Check '10 天前能不能留' 'True' $d.canKeep

Invoke-RestMethod -Method Post -Uri "$api/v1/days/$d10/keep" -Headers $h | Out-Null
$d = Invoke-RestMethod -Uri "$api/v1/days/$d10" -Headers $h
Check '留完之后是「留过」' 'True' $d.kept
Check '留完之后还能取消' 'True' $d.canUnkeep

Invoke-RestMethod -Method Delete -Uri "$api/v1/days/$d10/keep" -Headers $h | Out-Null
$d = Invoke-RestMethod -Uri "$api/v1/days/$d10" -Headers $h
Check '取消之后回到没留' 'False' $d.kept
Check '取消之后原文还在' '1' (Sql "select count(*) from messages where day_id=$day10 and kind<>'card';").Trim()

Invoke-RestMethod -Method Post -Uri "$api/v1/days/$d10/keep" -Headers $h | Out-Null
$d = Invoke-RestMethod -Uri "$api/v1/days/$d10" -Headers $h
Check '还能再留一次' 'True' $d.kept

Write-Host "`n== 5. 门：关着的时候能不能发消息 ==" -ForegroundColor Cyan
Invoke-RestMethod -Method Post -Uri "$api/v1/door/close" -Headers $h -ContentType 'application/json' `
  -Body (@{ line = '今晚到这儿' } | ConvertTo-Json -Compress) | Out-Null
try {
  Invoke-RestMethod -Method Post -Uri "$api/v1/messages" -Headers $h -ContentType 'application/json' `
    -Body (@{ text = '还在吗'; clientId = 'door-1' } | ConvertTo-Json -Compress) -ErrorAction Stop | Out-Null
  Check '关门时发消息' '被拒绝' '竟然成功了'
} catch {
  Check '关门时发消息' 'door_closed' ($_.ErrorDetails.Message | ConvertFrom-Json).error.code
}
$feed = Invoke-RestMethod -Uri "$api/v1/feed?after=0" -Headers $h
Check '关门时拉消息' '0' $feed.items.Count

Write-Host "`n== 6. 开门必须带卡 ==" -ForegroundColor Cyan
try {
  Invoke-RestMethod -Method Post -Uri "$api/v1/door/knock" -Headers $h -ContentType 'application/json' `
    -Body (@{ card = '' } | ConvertTo-Json -Compress) -ErrorAction Stop | Out-Null
  Check '不带卡开门' '被拒绝' '竟然成功了'
} catch {
  Check '不带卡开门' 'no_card' ($_.ErrorDetails.Message | ConvertFrom-Json).error.code
}
Invoke-RestMethod -Method Post -Uri "$api/v1/door/knock" -Headers $h -ContentType 'application/json' `
  -Body (@{ card = '早点睡' } | ConvertTo-Json -Compress) | Out-Null
$feed = Invoke-RestMethod -Uri "$api/v1/feed?after=0" -Headers $h
Check '带卡开门后能看到消息' 'True' ($feed.items.Count -gt 0)

Write-Host "`n== 7. 负向：锁定 / 空句子 / 撤回窗口 / 重复注册 ==" -ForegroundColor Cyan

# 第 21 天之后不能再取消留
try {
  Invoke-RestMethod -Method Delete -Uri "$api/v1/days/$d21/keep" -Headers $h -ErrorAction Stop | Out-Null
  Check '第 21 天后取消留' '被拒绝' '竟然允许了'
} catch {
  Check '第 21 天后取消留' 'locked' ($_.ErrorDetails.Message | ConvertFrom-Json).error.code
}

# 关门那句不能是空白
try {
  Invoke-RestMethod -Method Post -Uri "$api/v1/door/close" -Headers $h -ContentType 'application/json' `
    -Body (@{ line = '   ' } | ConvertTo-Json -Compress) -ErrorAction Stop | Out-Null
  Check '关门那句为空' '被拒绝' '竟然允许了'
} catch {
  Check '关门那句为空' 'empty_line' ($_.ErrorDetails.Message | ConvertFrom-Json).error.code
}

# 3 分钟前的消息撤不回（越过 2 分钟窗口）
$uid = (Sql "select id from users where phone='$phone';").Trim()
Sql "insert into messages (room_id, day_id, seq, sender_id, kind, body, client_id, created_at) values ('$room', $day10, 90, '$uid', 'text', '旧消息', 'story-old-1', now() - interval '3 minutes');" | Out-Null
$oldId = (Sql "select id from messages where room_id='$room' and client_id='story-old-1';").Trim()
try {
  Invoke-RestMethod -Method Post -Uri "$api/v1/messages/$oldId/recall" -Headers $h -ErrorAction Stop | Out-Null
  Check '3 分钟前的消息撤回' '被拒绝' '竟然撤回了'
} catch {
  Check '3 分钟前的消息撤回' 'cannot_recall' ($_.ErrorDetails.Message | ConvertFrom-Json).error.code
}

# 同一个手机号不能注册两次
try {
  Invoke-RestMethod -Method Post -Uri "$api/v1/auth/register" -ContentType 'application/json' `
    -Body (@{ phone = $phone; password = '12345678' } | ConvertTo-Json -Compress) -ErrorAction Stop | Out-Null
  Check '同一手机号注册两次' '被拒绝' '竟然成功'
} catch {
  Check '同一手机号注册两次' 'phone_taken' ($_.ErrorDetails.Message | ConvertFrom-Json).error.code
}

Write-Host "`n== 结果 ==" -ForegroundColor Cyan
$rows | Format-Table -AutoSize | Out-String -Width 120 | Write-Host
$bad = ($rows | Where-Object { $_.'结论' -eq '✗' }).Count
if ($bad -eq 0) {
  Write-Host "全部通过（$($rows.Count) 项）" -ForegroundColor Green
} else {
  Write-Host "有 $bad 项不符合预期，上面标了 ✗" -ForegroundColor Red
}

# 清理测试数据
Sql "delete from day_marks where day_id in (select id from days where room_id='$room');" | Out-Null
Sql "delete from day_cards where day_id in (select id from days where room_id='$room');" | Out-Null
Sql "delete from day_keeps where day_id in (select id from days where room_id='$room');" | Out-Null
Sql "delete from day_moments where day_id in (select id from days where room_id='$room');" | Out-Null
Sql "delete from messages where room_id='$room';" | Out-Null
Sql "delete from days where room_id='$room';" | Out-Null
Sql "delete from door_closures where room_id='$room';" | Out-Null
