window.__ModuleLoader__.load({
  id: '@local/dsh-remote-access',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const S = {
      page: { display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 640 },
      card: {
        border: '1px solid var(--dsw-alias-border, rgba(128,128,128,.28))',
        borderRadius: 12,
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        background: 'var(--dsw-alias-bg-secondary, rgba(128,128,128,.06))',
      },
      label: {
        fontSize: 12,
        color: 'var(--dsw-alias-text-secondary, #8b95a8)',
        marginBottom: 4,
        display: 'block',
      },
      input: {
        width: '100%',
        boxSizing: 'border-box',
        padding: '9px 11px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border, rgba(128,128,128,.3))',
        background: 'var(--dsw-alias-bg-primary, transparent)',
        color: 'inherit',
        font: 'inherit',
      },
      row: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
      button: {
        padding: '9px 14px',
        borderRadius: 8,
        border: '1px solid transparent',
        background: 'var(--dsw-alias-accent, #35d69b)',
        color: '#052017',
        fontWeight: 600,
        cursor: 'pointer',
        font: 'inherit',
      },
      ghost: {
        padding: '9px 14px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border, rgba(128,128,128,.35))',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        font: 'inherit',
      },
      msg: { fontSize: 12, color: '#ff8a8a', minHeight: 16 },
      ok: { color: '#35d69b' },
      muted: { fontSize: 12, color: 'var(--dsw-alias-text-secondary, #8b95a8)' },
      title: { fontSize: 15, fontWeight: 650 },
      field: { display: 'flex', flexDirection: 'column' },
    };

    function Field({ label, children }) {
      return h('label', { style: S.field }, h('span', { style: S.label }, label), children);
    }

    function RemoteAccessSection() {
      const [st, setSt] = React.useState(null);
      const [hub, setHub] = React.useState('https://dsh.521toy.cn');
      const [user, setUser] = React.useState('');
      const [pass, setPass] = React.useState('');
      const [device, setDevice] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [msg, setMsg] = React.useState('');
      const [ok, setOk] = React.useState(false);
      // 已登录（配置里有 token + deviceId）时只显示账号卡片；只有点「切换账号」才展开表单。
      const [editing, setEditing] = React.useState(false);
      // 只把已保存的网站/设备名填进表单一次，之后轮询不再覆盖用户正在编辑的内容。
      const seeded = React.useRef(false);

      const applyStatus = React.useCallback((j) => {
        setSt(j);
        if (!seeded.current) {
          seeded.current = true;
          if (j && j.hub) setHub(j.hub);
          if (j && j.device) setDevice(j.device);
        }
      }, []);

      const load = React.useCallback(async () => {
        try {
          const r = await fetch('/_remote-access/status', { cache: 'no-store' });
          applyStatus(await r.json());
        } catch {
          setMsg('读取插件状态失败');
        }
      }, [applyStatus]);

      React.useEffect(() => {
        load();
        // 中继是异步连上的：轮询状态，避免「刚登录」和「已连接」两处说法打架。
        const timer = setInterval(load, 5000);
        return () => clearInterval(timer);
      }, [load]);

      const submit = async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setMsg('');
        setOk(false);
        try {
          const r = await fetch('/_remote-access/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ hub, user, pass, deviceName: device }),
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok || !j.ok) {
            setMsg(j.error || '登录失败');
            return;
          }
          applyStatus(j);
          setEditing(false);
          setOk(true);
          setMsg('登录成功');
          setPass('');
          setUser('');
        } catch (e) {
          setMsg('网络错误：' + (e && e.message ? e.message : e));
        } finally {
          setBusy(false);
        }
      };

      const logout = async () => {
        if (busy) return;
        setBusy(true);
        setMsg('');
        setOk(false);
        try {
          const r = await fetch('/_remote-access/logout', { method: 'POST' });
          const j = await r.json().catch(() => ({}));
          applyStatus(j);
          setEditing(false);
          setUser('');
          setPass('');
          setMsg('已断开登录');
        } catch {
          setMsg('断开失败');
        } finally {
          setBusy(false);
        }
      };

      const configured = !!(st && st.configured);
      const connected = !!(st && st.connected);
      const stateText = !st
        ? '读取中…'
        : connected
          ? '已连接'
          : configured
            ? '未连接（等待中继重连）'
            : '未登录';

      return h(
        'div',
        { style: S.page },
        h('div', { style: S.title }, '远程访问'),
        h(
          'div',
          { style: S.muted },
          configured
            ? '这台机器已登录并绑定设备；手机浏览器打开同一个网站即可访问。'
            : '用你网站上的账号登录；插件替你换 token、创建设备并连上中继。密码不会保存。',
        ),
        h(
          'div',
          { style: S.card },
          h(
            'div',
            { style: S.row },
            h('span', { style: S.muted }, '状态'),
            h('b', connected ? { style: S.ok } : null, stateText),
            st && st.hub ? h('span', { style: S.muted }, '· ' + st.hub) : null,
          ),
          st && st.device
            ? h('div', { style: S.muted }, '设备：' + st.device)
            : null,
          st && st.error
            ? h('div', { style: S.msg }, String(st.error))
            : null,
          configured
            ? h(
                'div',
                { style: S.row },
                h(
                  'button',
                  {
                    type: 'button',
                    style: S.ghost,
                    onClick: () => {
                      setMsg('');
                      setOk(false);
                      setEditing((v) => !v);
                    },
                    disabled: busy,
                  },
                  editing ? '取消切换' : '切换账号',
                ),
                h(
                  'button',
                  { type: 'button', style: { ...S.ghost, color: '#ff8a8a' }, onClick: logout, disabled: busy },
                  busy ? '处理中…' : '断开登录',
                ),
              )
            : null,
          msg ? h('div', { style: ok ? { ...S.msg, ...S.ok } : S.msg }, msg) : null,
        ),
        (!configured || editing) &&
          h(
            'form',
            { onSubmit: submit, style: S.card },
            configured
              ? h('div', { style: S.muted }, '用另一个账号登录会替换当前设备和登录状态。')
              : null,
            h(
              Field,
              { label: '网站' },
              h('input', {
                style: S.input,
                value: hub,
                onChange: (e) => setHub(e.target.value),
                placeholder: 'https://dsh.521toy.cn',
                autoCapitalize: 'none',
                autoCorrect: 'off',
                spellCheck: false,
              }),
            ),
            h(
              Field,
              { label: '用户名 / 手机号' },
              h('input', {
                style: S.input,
                value: user,
                onChange: (e) => setUser(e.target.value),
                autoCapitalize: 'none',
                autoCorrect: 'off',
                spellCheck: false,
              }),
            ),
            h(
              Field,
              { label: '密码' },
              h('input', {
                style: S.input,
                type: 'password',
                value: pass,
                onChange: (e) => setPass(e.target.value),
              }),
            ),
            h(
              Field,
              { label: '设备名（可选）' },
              h('input', {
                style: S.input,
                value: device,
                onChange: (e) => setDevice(e.target.value),
                placeholder: '例如：Z的Mac mini',
              }),
            ),
            h(
              'div',
              { style: S.row },
              h(
                'button',
                { type: 'submit', style: S.button, disabled: busy },
                busy ? '登录中…' : '登录并连接',
              ),
              configured
                ? h(
                    'button',
                    {
                      type: 'button',
                      style: S.ghost,
                      onClick: () => {
                        setEditing(false);
                        setMsg('');
                        setPass('');
                      },
                      disabled: busy,
                    },
                    '取消',
                  )
                : null,
            ),
          ),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'remote-access',
              order: 30,
              label: () => '远程访问',
            },
            RemoteAccessSection,
          ),
        );
      },
    };
  },
});
