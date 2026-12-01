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
                                              └─ 本机 cookie 由 authenticatedUrl() 换取
```

## 要求

- DSH 版本包含 `webServer` 与 `connection` 服务（当前 Desktop / Web 组合都有）；
- 旧客户端已经登录过，配置文件里有 `token` 和 `deviceId`；
- 中继地址可出网访问。

## 排查

- 中继日志出现 `agent online device=...` 表示插件已连上；
- 手机打开空白/401：检查本机 Harness 是否在运行、插件是否启用；
- token 过期：重新登录旧客户端或更新配置后重载插件。
