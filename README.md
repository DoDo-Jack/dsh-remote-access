# dsh-remote-access

把本机 DeepSeek Harness 接到「远程 Harness」中继（`https://dsh.521toy.cn`），
让手机浏览器直接访问，替代以前的 macOS 菜单栏 / Windows 托盘客户端。

## 工作方式

- 插件在 Host 进程里出站连中继（`/agent`），不开任何入站端口；
- 中继把手机的 HTTP / WebSocket 请求转发进来，插件再用本机
  `ctx.webServer` + `ctx.connection.authenticatedUrl()` 换到本机登录态，
  代理到 `127.0.0.1:<port>`；
- 不修改 Harness 的监听地址，不依赖 `--remote-debugging-port`。

## 登录 / 配置

打开 DSH 的 **设置 → 远程访问**，输入网站地址、用户名/手机号和密码，
点「登录并连接」。插件会：

1. 用你的账号调用 `/_hub/api/login/password` 换 token；
2. 用 token 查/建设备（`/_hub/api/devices`）；
3. 把 `token` + `deviceId` 存到 `~/.dsh/dsh-remote-access.json`（0600）；
4. 连上中继，手机设备列表里这台电脑变为在线。

**密码只用于这次登录，不会写盘。** 换账号、token 过期或换设备时，
在同一页面重新登录即可；「断开」会清掉本地 token 并关闭中继连接。

第一次升级时，如果新配置不存在，插件会把旧客户端
`~/Library/Application Support/RemoteHarness/config.json` 里的
`hub/token/deviceId/deviceName` 迁到新文件，之后就不再依赖旧客户端。

## 安装

```sh
# 在 DSH 的插件管理里安装本目录，或：
dsh plugin --profile desktop add /path/to/dsh-remote-access
```

安装后在 **设置 → 插件** 里启用「远程访问」。

## 安全

- 中继只看到一个出站 WebSocket；本机登录 cookie 不离开本机；
- 插件以 Host 权限运行，只应安装可信来源的版本；
- token 存在旧客户端配置文件里，注意文件权限。

## 限制

- 插件和中继之间同一台设备只能有一个连接，旧客户端要退出；
- 中继的「远程重启 Harness」会失败（插件本身就在 Harness 里）；
- 密码不保存，只保存中继 token；token 过期就在设置页重新登录。
