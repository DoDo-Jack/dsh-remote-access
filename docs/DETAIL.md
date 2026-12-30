# 远程访问插件

## 它解决什么

以前手机要访问电脑上的 Harness，需要在电脑上额外装一个菜单栏/托盘客户端：
它负责出站连中继、把手机请求转给本机 Harness，还要拿到本机带 token 的地址。
这带来安装、权限、登录项和「谁拉起 Harness」的问题。

本插件把这件事放进 Harness 自己：Harness 启动时插件就上线，主动出站连中继，
手机仍然走浏览器。电脑端不再需要第二个常驻程序。

## 数据流

```
手机浏览器 ──HTTPS/WS──▶ 中继(/agent) ──▶ 插件（Harness Host 进程）
                                              │
                                              ├─ fetch/WS → 127.0.0.1:<Harness 端口>
                                              └─ 本机鉴权：插件自注册 provider + 私有请求头
```

## 登录

设置 → 远程访问：网站地址 + 用户名/手机号 + 密码。插件在 Host 侧换 token、
查/建设备、保存 `~/.dsh/dsh-remote-access.json`（0600），再连中继。
密码不落盘；token 过期就在同一页重新登录。

登录成功后这一栏只显示状态卡片（网站、设备、是否已连上中继），不再摆着登录表单；
要换账号点「切换账号」，要清掉本机 token 点「断开登录」。

本机鉴权改由插件自己负责：启动时用 `ctx.connection.createPeer()` 建一个 owner Peer，
并 `ctx.connection.authentication.register()` 注册一个只认私有请求头
`x-dsh-remote-access`（每进程随机，不出本机）的校验器；转发手机请求时带上它。
DSH 0.3 起 `ctx.connection.authenticatedUrl()` 已移除，不要再依赖。

## 要求

- DSH 版本包含 `webServer`、`connection`、`connection.authentication` 服务（0.3 及以上的 Desktop / Web 组合都有）；
- 中继地址可出网访问；
- 旧客户端的配置会在首次升级时自动迁移，之后可删。

## 排查

- 中继日志出现 `agent online device=...` 表示插件已连上；
- 手机打开空白/401：检查本机 Harness 是否在运行、插件是否启用；
- token 过期：重新登录旧客户端或更新配置后重载插件。
