# dsh-remote-access

把本机 DeepSeek Harness 接到「远程 Harness」中继（`https://dsh.521toy.cn`），
让手机浏览器直接访问，替代以前的 macOS 菜单栏 / Windows 托盘客户端。

## 工作方式

- 插件在 Host 进程里出站连中继（`/agent`），不开任何入站端口；
- 中继把手机的 HTTP / WebSocket 请求转发进来，插件再用本机
  `ctx.webServer` + `ctx.connection.authenticatedUrl()` 换到本机登录态，
  代理到 `127.0.0.1:<port>`；
- 不修改 Harness 的监听地址，不依赖 `--remote-debugging-port`。

## 配置

插件启动时读取旧客户端留下的登录配置：

```
~/Library/Application Support/RemoteHarness/config.json
```

需要 `hub`、`token`、`deviceId` 三个字段。换账号或 token 过期后，
重新登录一次旧客户端或改用后续版本的内置登录页，然后重载插件。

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

- 旧客户端退出后，本插件接管同一台设备；不能同时在线；
- 中继的「远程重启 Harness」会失败（插件本身就在 Harness 里）；
- 本版本不含登录 UI，账号换绑需要更新配置文件。
