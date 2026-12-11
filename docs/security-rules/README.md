# 安全规则（数据库与存储）

> 导出时间：2026-12-11　环境：`cloud1-d9geumc61a10a9703`
> 机器可读版本见同目录 `database-acl.json`。

## 结论

| 对象 | 当前权限 | 说明 |
|---|---|---|
| 29 个业务集合（`esports_*` / `auction_*`） | `ADMINONLY` | 仅云函数可读写，前端一律通过云函数访问 |
| `auction_live_public` | `READONLY` | 所有用户可读、仅云函数可写；小程序拍卖页直接 `watch` 这个集合 |
| 云存储 | 仅创建者与管理员可读写 | 头像由用户自己上传，页面展示走云函数生成的临时链接 |

## 为什么必须是 ADMINONLY

`PRIVATE`（仅创建者可读写）在微信云开发里允许前端**创建**文档，并读写 `_openid` 等于自己的文档。
云函数写入的文档会带上调用者的 `_openid`，所以在 `PRIVATE` 下用户可以直接从小程序端：

- 改自己的出价、报名、战队成员等记录，绕过云函数里的全部校验与事务；
- 往 `esports_admins` 写一条 `{ uid, role: 'admin', status: 'active' }`，把自己提成管理员。

2026-12-11 之前这些集合全部是 `PRIVATE`，已统一改为 `ADMINONLY`（见下方变更记录）。

## 核对与修复命令

需要本机已登录 CloudBase CLI（`cloudbase login`）。

```powershell
$env = 'cloud1-d9geumc61a10a9703'

# 查单个集合
cloudbase api tcb DescribeDatabaseACL --api-version 2018-06-08 --json -e $env `
  --body ('{"EnvId":"' + $env + '","CollectionName":"esports_players"}')

# 改单个集合
cloudbase api tcb ModifyDatabaseACL --api-version 2018-06-08 --json -e $env `
  --body ('{"EnvId":"' + $env + '","CollectionName":"esports_players","AclTag":"ADMINONLY"}')

# 查存储权限
cloudbase storage get-acl -e $env
```

批量核对：读 `database-acl.json` 的 `collections`，逐个调用 `DescribeDatabaseACL` 比对 `AclTag` 即可。

## 变更记录

- 2026-12-11：29 个集合 `PRIVATE` → `ADMINONLY`（`esports_admins` 优先改，其余同批）；`auction_live_public` 维持 `READONLY` 不变。改后已逐个回读确认。
- 新增集合时：默认建出来是 `PRIVATE`，必须手动改成 `ADMINONLY` 并补进 `database-acl.json`。

## 还需在控制台确认的一项

- 存储的**单文件大小上限**：客户端已限制头像 5MB，但真正兜底要靠云存储配置里的单文件大小限制，请确认已按 5MB 设置。
