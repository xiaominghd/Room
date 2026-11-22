# 一键自检：把四套测试都跑一遍，只输出结论
#
# 用法（在仓库根目录，或者任意位置都行）：
#   powershell -ExecutionPolicy Bypass -File D:\Work\IM\server\scripts\check-all.ps1
#
# 需要：Docker Desktop 已启动、room-db 容器在跑。

$ErrorActionPreference = 'Continue'
$root = 'D:\Work\IM'
$docker = "C:\Program Files\Docker\Docker\resources\bin\docker.exe"
$summary = @()

function Line($name, $ok, $detail) {
  $script:summary += [pscustomobject]@{ 项目 = $name; 结果 = $(if ($ok) { '✓ 通过' } else { '✗ 不通过' }); 明细 = $detail }
}

Write-Host '1/4 界面…' -ForegroundColor Cyan
Push-Location $root
$smoke = node _design/smoke.js 2>&1 | Out-String
$smokeOk = $smoke -match '全部通过'
$smokeCount = ([regex]::Matches($smoke, '(?m)^  ok ')).Count
Line '界面交互' $smokeOk "$smokeCount 项"

Write-Host '2/4 接口…' -ForegroundColor Cyan
Push-Location "$root\server\api"
$api = node test/api.test.js 2>&1 | Out-String
$apiOk = $api -match 'pass 11' -or ($api -match 'pass (\d+)' -and $api -notmatch 'fail [1-9]')
$apiPass = if ($api -match 'pass (\d+)') { $Matches[1] } else { '?' }
$apiFail = if ($api -match 'fail (\d+)') { $Matches[1] } else { '?' }
Line '接口逻辑' ($apiFail -eq '0') "$apiPass 通过 / $apiFail 失败"
Pop-Location

Write-Host '3/4 业务规则（21 天故事）…' -ForegroundColor Cyan
$story = powershell -ExecutionPolicy Bypass -File "$root\server\scripts\verify-story.ps1" 2>&1 | Out-String
$storyOk = $story -match '全部通过'
$storyCount = if ($story -match '全部通过（(\d+) 项）') { $Matches[1] } else { '?' }
Line '业务规则' $storyOk "$storyCount 项"
Pop-Location

Write-Host '4/4 数据库约束…' -ForegroundColor Cyan
$dbUp = (& $docker ps --format '{{.Names}}' 2>&1 | Out-String) -match 'room-db'
if (-not $dbUp) {
  Line '数据库约束' $false 'room-db 没在跑'
} else {
  & $docker cp "$root\server\verify.sql" room-db:/tmp/verify.sql 2>&1 | Out-Null
  $v = & $docker exec room-db psql -U room -d room -f /tmp/verify.sql 2>&1 | Out-String
  $errs = ([regex]::Matches($v, 'ERROR:')).Count
  $kept = ([regex]::Match($v, 'remaining_with_keep\s*\r?\n-+\r?\n\s*(\d+)')).Groups[1].Value
  $gone = ([regex]::Match($v, 'remaining_without_keep\s*\r?\n-+\r?\n\s*(\d+)')).Groups[1].Value
  $ok = ($errs -ge 11) -and ($kept -eq '1') -and ($gone -eq '0')
  Line '数据库约束' $ok "$errs 条按预期拒绝 / 留过剩 $kept 条 / 没留剩 $gone 条"
}

Write-Host ''
$summary | Format-Table -AutoSize | Out-String -Width 140 | Write-Host
$bad = @($summary | Where-Object { $_.结果 -like '*不通过*' }).Count
if ($bad -eq 0) {
  Write-Host '四套全过。可以放心继续改。' -ForegroundColor Green
} else {
  Write-Host "$bad 套没通过。把上面这张表整个复制给开发的人。" -ForegroundColor Red
  exit 1
}
