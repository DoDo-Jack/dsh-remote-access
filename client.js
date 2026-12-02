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

      const load = React.useCallback(async () => {
        try {
          const r = await fetch('/_remote-access/status', { cache: 'no-store' });
          const j = await r.json();
          setSt(j);
          if (j.hub) setHub(j.hub);
          if (j.device) setDevice(j.device);
        } catch {
          setMsg('读取插件状态失败');
        }
      }, []);

      React.useEffect(() => {
        load();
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
          setSt(j);
          setOk(true);
          setMsg('登录成功，中继已连接');
          setPass('');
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
          setSt(j);
          setMsg('已断开');
        } catch {
          setMsg('断开失败');
        } finally {
          setBusy(false);
        }
      };

      const stateText = !st
        ? '读取中…'
        : st.connected
          ? '已连接'
          : st.configured
            ? '未连接（中继离线）'
            : '未登录';

      return h(
        'div',
        { style: S.page },
        h('div', { style: S.title }, '远程访问'),
        h(
          'div',
          { style: S.muted },
          '用你网站上的账号登录；插件替你换 token、创建设备并连上中继。密码不会保存。',
        ),
        h(
          'div',
          { style: S.card },
          h(
            'div',
            { style: S.row },
            h('span', { style: S.muted }, '状态'),
            h('b', null, stateText),
            st && st.hub ? h('span', { style: S.muted }, '· ' + st.hub) : null,
          ),
          st && st.device
            ? h('div', { style: S.muted }, '设备：' + st.device)
            : null,
          st && st.error
            ? h('div', { style: S.msg }, String(st.error))
            : null,
        ),
        h(
          'form',
          { onSubmit: submit, style: S.card },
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
            st && st.configured
              ? h(
                  'button',
                  { type: 'button', style: S.ghost, onClick: logout, disabled: busy },
                  '断开',
                )
              : null,
          ),
          msg ? h('div', { style: ok ? { ...S.msg, ...S.ok } : S.msg }, msg) : null,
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
