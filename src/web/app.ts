import {
  createIcons, ArrowLeft, ArrowRight, Calendar, Check, CircleAlert, CloudUpload, Copy, Download, Ellipsis, Eye, File,
  FileArchive, FileText, FileType, Files, Film, HardDrive, Image, KeyRound, LayoutDashboard, LayoutGrid, Link, List,
  Lock, LogOut, MailPlus, Moon, Music, Pencil, Play, RefreshCw, Search, Shield, Sun, Trash2, Upload, User, UserCheck,
  UserPlus, UserX, X, Bell, Users, Tag, Settings as SettingsIcon, Unlink, Clock,
} from 'lucide';

const ICONS = {
  ArrowLeft, ArrowRight, Calendar, Check, CircleAlert, CloudUpload, Copy, Download, Ellipsis, Eye, File, FileArchive,
  FileText, FileType, Files, Film, HardDrive, Image, KeyRound, LayoutDashboard, LayoutGrid, Link, List, Lock, LogOut,
  MailPlus, Moon, Music, Pencil, Play, RefreshCw, Search, Shield, Sun, Trash2, Upload, User, UserCheck, UserPlus, UserX, X,
  Bell, Users, Tag, Settings: SettingsIcon, Unlink, Clock,
};

/* =========================================================================================
   Types
   ========================================================================================= */
type Kind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'other';
interface Me {
  id: number; username: string; displayName: string; role: 'admin' | 'user'; mustChangePassword: boolean;
  avatar: string | null; decoration: string | null; hasPassword: boolean; hasDiscord: boolean;
}
interface AppState {
  needsSetup: boolean; user: Me | null; publicUrl: string; allowSharing: boolean;
  defaultExpiryDays: number; maxUploadBytes: number; discord: boolean; unread: number;
}
type Visibility = 'private' | 'friends';
interface FileItem {
  id: string; name: string; size: number; mime: string; kind: Kind; createdAt: number; owner: string; mine: boolean; shared: boolean;
  visibility: Visibility; description: string;
}
interface UserCard { id: number; username: string; displayName: string; avatar: string | null; decoration: string | null }
interface Clip { id: string; name: string; size: number; mime: string; kind: Kind; createdAt: number; visibility: Visibility; description: string; owner: UserCard }
interface ClipDetail extends Clip { tags: UserCard[]; canEdit: boolean; isOwner: boolean }
interface Notice { id: number; type: string; read: boolean; createdAt: number; file: { id: string; name: string } | null; actor: UserCard | null }
interface Share { slug: string; expiresAt: number | null; hasPassword: boolean; allowDownload: boolean; views: number; downloads: number; fileId?: string; name?: string; kind?: Kind }
interface AdminUser { id: number; username: string; displayName: string; avatar: string | null; decoration: string | null; role: 'admin' | 'user'; mustChangePassword: boolean; disabled: boolean; quotaBytes: number | null; usedBytes: number }
interface Invite { token: string; role: string; expiresAt: number; usedAt: number | null; usedBy: string | null }
interface Settings { publicUrl: string; maxUploadBytes: number; defaultExpiryDays: number; defaultQuotaBytes: number; allowSharing: boolean; adminSeesAll: boolean }

/* =========================================================================================
   Helpers
   ========================================================================================= */
const root = document.getElementById('root')!;
const layer = document.getElementById('layer')!;
const $ = <T extends HTMLElement = HTMLElement>(sel: string, el: ParentNode = document) => el.querySelector(sel) as T | null;

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const icon = (name: string) => `<i data-lucide="${name}"></i>`;
const paint = () => createIcons({ icons: ICONS });

const kindIcon: Record<Kind, string> = { video: 'film', image: 'image', audio: 'music', text: 'file-text', pdf: 'file-type', other: 'file-archive' };
const kindGroup: Record<Kind, string> = { video: 'media', image: 'media', audio: 'media', text: 'docs', pdf: 'docs', other: 'other' };
const GB = 1024 ** 3;

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}
function fmtDate(ts: number): string {
  const d = new Date(ts), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = (day(now) - day(d)) / 864e5;
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
function fmtExpiry(ts: number | null): string {
  if (!ts) return 'Never';
  const ms = ts - Date.now();
  if (ms <= 0) return 'Expired';
  const h = Math.round(ms / 36e5);
  if (h < 48) return `in ${Math.max(1, h)} hour${h === 1 ? '' : 's'}`;
  return `in ${Math.round(ms / 864e5)} days`;
}
const initials = (name: string) => name.split(/[\s._-]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

/** Round avatar with the Discord avatar decoration on top, or initials. */
function avatar(u: { displayName: string; avatar: string | null; decoration: string | null }, size = 32): string {
  const pic = u.avatar
    ? `<img class="pic" src="${esc(u.avatar)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="pic ini" style="font-size:${Math.round(size * 0.4)}px">${esc(initials(u.displayName))}</span>`;
  const deco = u.decoration ? `<img class="deco" src="${esc(u.decoration)}" alt="" referrerpolicy="no-referrer">` : '';
  return `<span class="av" style="width:${size}px;height:${size}px">${pic}${deco}</span>`;
}

/** Escapes text and turns @username into a link to that profile. */
function richText(text: string): string {
  return esc(text).replace(/(^|[^\w@])@([a-zA-Z0-9_.-]{1,32})/g, (_m, pre, name) =>
    `${pre}<a class="mention" href="/u/${name}" data-go="/u/${name}">@${name}</a>`);
}

const DISCORD_SVG = `<svg class="dc" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.32 4.37A19.8 19.8 0 0 0 15.43 3a13.6 13.6 0 0 0-.63 1.28 18.4 18.4 0 0 0-5.6 0A13.6 13.6 0 0 0 8.57 3a19.7 19.7 0 0 0-4.9 1.37C.57 9.03-.27 13.57.15 18.05a19.9 19.9 0 0 0 6.03 3.05c.49-.66.92-1.36 1.29-2.1-.71-.27-1.38-.6-2.02-.98.17-.12.34-.25.5-.38a14.2 14.2 0 0 0 12.1 0c.16.13.33.26.5.38-.64.38-1.32.71-2.02.98.37.74.8 1.44 1.29 2.1a19.9 19.9 0 0 0 6.03-3.05c.5-5.18-.84-9.69-3.55-13.68ZM8.02 15.33c-1.18 0-2.16-1.09-2.16-2.42s.95-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.33-.95 2.42-2.16 2.42Zm7.96 0c-1.18 0-2.16-1.09-2.16-2.42s.95-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.33-.95 2.42-2.16 2.42Z"/></svg>`;
const discordBtn = (mode: string, label: string, extra = '') =>
  `<a class="btn discord" href="/api/auth/discord?mode=${mode}${extra}">${DISCORD_SVG}${esc(label)}</a>`;

function timeAgo(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return fmtDate(ts);
}

function randomPassword(): string {
  const words = ['amber', 'birch', 'cedar', 'delta', 'ember', 'flint', 'grove', 'harbor', 'iris', 'juniper', 'kelp', 'lumen',
    'maple', 'north', 'orbit', 'pebble', 'quartz', 'river', 'slate', 'tidal', 'umber', 'vale', 'willow', 'zephyr'];
  const r = crypto.getRandomValues(new Uint32Array(3));
  return `${words[r[0] % words.length]}-${words[r[1] % words.length]}-${1000 + (r[2] % 9000)}`;
}

class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'X-Requested-With': 'fetch', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Session ended while using the app: go back to the sign-in screen.
    if (res.status === 401 && /^\/(files|shares|admin)/.test(path)) setTimeout(route);
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

function toast(msg: string, ic = 'check') {
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `${icon(ic)}<span></span>`;
  t.querySelector('span')!.textContent = msg;
  document.body.appendChild(t);
  paint();
  setTimeout(() => t.remove(), 2200);
}
const fail = (e: unknown) => toast(errMsg(e), 'circle-alert');

async function copy(text: string, msg = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  toast(msg);
}

/* ---------- modal + menu ---------- */
function modal(html: string, cls = ''): HTMLElement {
  layer.innerHTML = `<div class="overlay"><div class="modal ${cls}">${html}</div></div>`;
  const overlay = layer.firstElementChild as HTMLElement;
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) closeModal(); });
  paint();
  const first = overlay.querySelector<HTMLInputElement>('input:not([readonly]), select');
  first?.focus();
  return overlay.querySelector('.modal')!;
}
function closeModal() { layer.innerHTML = ''; }

function confirmModal(title: string, text: string, label: string, action: () => Promise<void>) {
  const m = modal(`
    <div class="modal-head"><h2>${esc(title)}</h2><button class="btn icon ghost" data-close>${icon('x')}</button></div>
    <div class="modal-body"><p style="margin:0">${text}</p><div class="error"></div></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>${esc(label)}</button></div>`);
  $('[data-ok]', m)!.onclick = async () => {
    try { await action(); closeModal(); } catch (e) { $('.error', m)!.textContent = errMsg(e); }
  };
}

/** Modal with a form. `submit` gets the form; throw to show an error. */
function formModal(title: string, body: string, label: string, submit: (form: HTMLFormElement) => Promise<void>) {
  const m = modal(`<form>
    <div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="btn icon ghost" data-close>${icon('x')}</button></div>
    <div class="modal-body">${body}<div class="error"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${esc(label)}</button></div></form>`);
  const form = $('form', m) as unknown as HTMLFormElement;
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector<HTMLButtonElement>('.modal-foot .primary')!;
    btn.disabled = true;
    try { await submit(form); } catch (err) { $('.error', m)!.textContent = errMsg(err); } finally { btn.disabled = false; }
  };
  return m;
}

/** Shows a secret (link, password) once with a copy button. */
function showSecret(title: string, text: string, value: string) {
  const m = modal(`
    <div class="modal-head"><h2>${esc(title)}</h2><button class="btn icon ghost" data-close>${icon('x')}</button></div>
    <div class="modal-body"><p class="muted" style="margin:0">${text}</p><div class="secret"></div></div>
    <div class="modal-foot"><button class="btn" data-close>Done</button><button class="btn primary" data-copy>${icon('copy')}Copy</button></div>`);
  $('.secret', m)!.textContent = value;
  $('[data-copy]', m)!.onclick = () => copy(value);
}

function closeMenu() { document.querySelectorAll('.menu').forEach(m => m.remove()); }
function menu(anchor: HTMLElement, html: string, onPick: (action: string) => void) {
  closeMenu();
  const r = anchor.getBoundingClientRect();
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = html;
  m.style.position = 'fixed';
  m.style.top = `${r.bottom + 4}px`;
  m.style.left = `${Math.max(8, Math.min(r.right - 200, innerWidth - 208))}px`;
  m.style.minWidth = '200px';
  document.body.appendChild(m);
  // Flip up if it would go off screen.
  const mr = m.getBoundingClientRect();
  if (mr.bottom > innerHeight - 8) m.style.top = `${Math.max(8, r.top - mr.height - 4)}px`;
  paint();
  m.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]');
    if (!b) return;
    closeMenu();
    onPick(b.dataset.a!);
  });
}
const menuItem = (a: string, ic: string, label: string) => `<button data-a="${a}">${icon(ic)}${esc(label)}</button>`;

const field = (label: string, name: string, type = 'text', attrs = '') =>
  `<label class="field">${esc(label)}<input class="input" name="${name}" type="${type}" ${attrs}></label>`;
const switchEl = (name: string, on: boolean) => `<button type="button" class="switch ${on ? 'on' : ''}" data-switch="${name}"></button>`;
const isOn = (el: ParentNode, name: string) => !!$(`[data-switch="${name}"]`, el)?.classList.contains('on');
const val = (form: HTMLFormElement, name: string) => (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement).value;
const themeBtn = (extra = '') => `<button type="button" class="btn icon ghost theme-toggle ${extra}" title="Toggle theme">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>`;

/* =========================================================================================
   Router
   ========================================================================================= */
let state: AppState;
let tab: 'files' | 'shared' | 'admin' | 'friends' | 'profile' | 'clip' = 'files';

function go(path: string) {
  history.pushState(null, '', path);
  route();
}

async function route() {
  closeModal(); closeMenu();
  friendsCache = null; // may belong to another account after signing out and in
  const p = location.pathname;
  // Messages passed back from the Discord sign-in redirect.
  const qs = new URLSearchParams(location.search);
  if (qs.has('error') || qs.has('linked')) {
    const err = qs.get('error');
    history.replaceState(null, '', p);
    setTimeout(() => (err ? toast(err, 'circle-alert') : toast('Discord linked')), 50);
  }
  const share = p.match(/^\/s\/([A-Za-z0-9]+)$/);
  if (share) return sharePage(share[1]);
  try {
    state = await api<AppState>('GET', '/state');
  } catch (e) {
    root.innerHTML = `<div class="center"><div class="empty">${icon('circle-alert')}<b>Can't reach the server</b><span>${esc(errMsg(e))}</span></div></div>`;
    return paint();
  }
  if (state.needsSetup) { history.replaceState(null, '', '/'); return setupPage(); }
  const invite = p.match(/^\/invite\/([A-Za-z0-9]+)$/);
  if (invite) return invitePage(invite[1]);
  if (!state.user) return loginPage();
  if (state.user.mustChangePassword) return forcePasswordPage();
  const prof = p.match(/^\/u\/([A-Za-z0-9_.-]+)$/);
  const clip = p.match(/^\/f\/([A-Za-z0-9]+)$/);
  tab = p === '/shared' ? 'shared' : p === '/admin' && state.user.role === 'admin' ? 'admin'
    : p === '/friends' ? 'friends' : prof ? 'profile' : clip ? 'clip' : 'files';
  appShell(prof?.[1] ?? clip?.[1]);
}
window.addEventListener('popstate', route);

/* =========================================================================================
   Auth screens (first-launch setup, login, invite, forced password change)
   ========================================================================================= */
function authPage(title: string, sub: string, fields: string, label: string, submit: (form: HTMLFormElement) => Promise<void>, foot = '', alt = '') {
  root.innerHTML = `
    <div class="center"><form class="auth" novalidate>
      <div class="card-box">
        <div><h1>${esc(title)}</h1><p class="muted">${sub}</p></div>
        ${fields}
        <div class="error"></div>
        <button class="btn primary" style="justify-content:center">${esc(label)} ${icon('arrow-right')}</button>
        ${alt ? `<div class="or"><span>or</span></div>${alt}` : ''}
      </div>
      ${foot ? `<p class="muted" style="text-align:center;font-size:13px">${foot}</p>` : ''}
    </form></div>${themeBtn('corner')}`;
  paint();
  const form = $('form', root) as unknown as HTMLFormElement;
  form.querySelector('input')?.focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector('button.primary') as HTMLButtonElement;
    const err = $('.error', form)!;
    err.textContent = '';
    btn.disabled = true;
    try { await submit(form); } catch (x) { err.textContent = errMsg(x); } finally { btn.disabled = false; }
  };
}

function checkConfirm(form: HTMLFormElement) {
  if (val(form, 'password') !== val(form, 'confirm')) throw new Error("Passwords don't match");
}

function setupPage() {
  authPage('Create your account', 'This is the first account, so it will be the admin. You can add other people later.',
    field('Username', 'username', 'text', 'autocomplete="username" autocapitalize="none"') +
    field('Password', 'password', 'password', 'autocomplete="new-password" placeholder="At least 8 characters"') +
    field('Confirm password', 'confirm', 'password', 'autocomplete="new-password"'),
    'Create account',
    async form => {
      checkConfirm(form);
      await api('POST', '/setup', { username: val(form, 'username'), password: val(form, 'password') });
      go('/');
    },
    'This screen only appears the first time the app runs.',
    state.discord ? discordBtn('setup', 'Create with Discord') : '');
}

function loginPage() {
  authPage('Sign in', 'Welcome back.',
    field('Username', 'username', 'text', 'autocomplete="username" autocapitalize="none"') +
    field('Password', 'password', 'password', 'autocomplete="current-password"'),
    'Sign in',
    async form => {
      await api('POST', '/auth/login', { username: val(form, 'username'), password: val(form, 'password') });
      route();
    },
    'Got an invite? Open the link you were sent to create your account.',
    state.discord ? discordBtn('login', 'Sign in with Discord') : '');
}

async function invitePage(token: string) {
  try {
    await api('GET', `/invites/${token}`);
  } catch (e) {
    root.innerHTML = `<div class="center"><div class="auth"><div class="card-box"><h1>Invite not valid</h1>
      <p class="muted">${esc(errMsg(e))}</p><button class="btn" data-go="/">Go to sign in</button></div></div></div>${themeBtn('corner')}`;
    return paint();
  }
  authPage("You're invited", 'Pick a username and password to create your account.',
    field('Your name', 'displayName', 'text', 'autocomplete="name" placeholder="Optional"') +
    field('Username', 'username', 'text', 'autocomplete="username" autocapitalize="none"') +
    field('Password', 'password', 'password', 'autocomplete="new-password" placeholder="At least 8 characters"') +
    field('Confirm password', 'confirm', 'password', 'autocomplete="new-password"'),
    'Create account',
    async form => {
      checkConfirm(form);
      await api('POST', `/invites/${token}/accept`, { displayName: val(form, 'displayName'), username: val(form, 'username'), password: val(form, 'password') });
      go('/');
    }, '', state.discord ? discordBtn('invite', 'Sign up with Discord', `&invite=${token}`) : '');
}

function forcePasswordPage() {
  authPage('Set a new password', 'Your account has a temporary password. Choose your own to continue.',
    field('Temporary password', 'current', 'password', 'autocomplete="current-password"') +
    field('New password', 'password', 'password', 'autocomplete="new-password" placeholder="At least 8 characters"') +
    field('Confirm new password', 'confirm', 'password', 'autocomplete="new-password"'),
    'Save password',
    async form => {
      checkConfirm(form);
      await api('POST', '/auth/password', { current: val(form, 'current'), password: val(form, 'password') });
      route();
    },
    `<a href="#" data-logout style="color:inherit">Sign out</a>`);
}

/* =========================================================================================
   App shell
   ========================================================================================= */
function appShell(param?: string) {
  const u = state.user!;
  const t = (id: typeof tab, path: string, ic: string, label: string) =>
    `<button data-go="${path}" class="${tab === id ? 'active' : ''}">${icon(ic)}<span>${label}</span></button>`;
  root.innerHTML = `
    <header class="top">
      <nav class="tabs">${t('files', '/', 'files', 'Files')}${t('friends', '/friends', 'users', 'Friends')}${state.allowSharing ? t('shared', '/shared', 'link', 'Shared') : ''}</nav>
      <div class="search ${tab === 'files' ? '' : 'hidden'}">${icon('search')}<input class="input" id="q" placeholder="Search files…" value="${esc(query)}"></div>
      <div class="${tab === 'files' ? 'hidden' : 'grow'}"></div>
      <button class="btn primary" data-pick>${icon('upload')}<span class="lbl">Upload</span></button>
      ${themeBtn()}
      <button class="btn icon ghost bell" id="bellBtn" title="Notifications">${icon('bell')}<span class="dot ${state.unread ? '' : 'hidden'}">${state.unread}</span></button>
      <button class="avatar-btn" id="avatarBtn" title="${esc(u.displayName)}">${avatar(u, 32)}</button>
    </header>
    <main id="main"></main>`;
  paint();
  $('#q')!.oninput = e => { query = (e.target as HTMLInputElement).value.toLowerCase(); renderFiles(); };
  if (tab === 'files') filesTab();
  else if (tab === 'shared') sharedTab();
  else if (tab === 'friends') friendsPage();
  else if (tab === 'profile') profilePage(param!);
  else if (tab === 'clip') clipPage(param!);
  else adminTab();
}

function profileMenu(anchor: HTMLElement) {
  const u = state.user!;
  menu(anchor, `
    <div style="padding:8px 10px"><b>${esc(u.displayName)}</b><div class="muted" style="font-size:12px">@${esc(u.username)} · ${u.role === 'admin' ? 'Admin' : 'User'}</div></div><hr>
    ${menuItem('profile', 'user', 'Your profile')}
    ${menuItem('friends', 'users', 'Friends')}
    ${menuItem('settings', 'settings', 'Settings')}
    ${u.role === 'admin' ? menuItem('admin', 'layout-dashboard', 'Admin dashboard') : ''}<hr>
    ${menuItem('logout', 'log-out', 'Sign out')}`,
    a => {
      if (a === 'profile') go(`/u/${u.username}`);
      if (a === 'friends') go('/friends');
      if (a === 'settings') settingsModal();
      if (a === 'admin') go('/admin');
      if (a === 'logout') logout();
    });
}

async function logout() {
  await api('POST', '/auth/logout').catch(() => {});
  go('/');
}

function settingsModal() {
  const u = state.user!;
  const m = formModal('Settings', `
    ${field('Display name', 'displayName', 'text', `value="${esc(u.displayName)}" maxlength="40"`)}
    <div class="opt"><div class="row grow">${avatar(u, 40)}<div class="txt"><b>Discord</b>
      <small>${u.hasDiscord ? 'Linked. Your avatar and decoration update each time you sign in with Discord.' : 'Link it to sign in with Discord and use your Discord avatar.'}</small></div></div>
      ${u.hasDiscord ? `<button type="button" class="btn small" id="unlinkDc">${icon('unlink')}Unlink</button>`
        : state.discord ? discordBtn('link', 'Link').replace('btn discord', 'btn discord small') : '<small class="muted">Not set up on this server</small>'}</div>
    <div class="opt"><div class="txt"><b>Password</b><small>${u.hasPassword ? 'Used to sign in with your username.' : "You don't have one yet. Set one to sign in without Discord."}</small></div>
      <button type="button" class="btn small" id="pwBtn">${icon('key-round')}${u.hasPassword ? 'Change' : 'Set password'}</button></div>`,
    'Save',
    async form => {
      await api('PATCH', '/me', { displayName: val(form, 'displayName') });
      closeModal();
      toast('Saved');
      route();
    });
  $('#pwBtn', m)!.onclick = changePasswordModal;
  const un = $('#unlinkDc', m);
  if (un) un.onclick = () => api('POST', '/auth/discord/unlink').then(() => { toast('Discord unlinked'); route(); }).catch(fail);
}

function changePasswordModal() {
  formModal(state.user!.hasPassword ? 'Change password' : 'Set password',
    (state.user!.hasPassword ? field('Current password', 'current', 'password', 'autocomplete="current-password"') : '') +
    field('New password', 'password', 'password', 'autocomplete="new-password" placeholder="At least 8 characters"') +
    field('Confirm new password', 'confirm', 'password', 'autocomplete="new-password"'),
    'Save',
    async form => {
      checkConfirm(form);
      const current = state.user!.hasPassword ? val(form, 'current') : undefined;
      await api('POST', '/auth/password', { current, password: val(form, 'password') });
      closeModal();
      toast('Password saved. Other devices were signed out.');
      state.user!.hasPassword = true;
    });
}

/* =========================================================================================
   Files tab
   ========================================================================================= */
let files: FileItem[] = [];
let view = localStorage.getItem('fs-view') === 'list' ? 'list' : 'grid';
let filter = 'all';
let query = '';

const rawUrl = (f: FileItem) => `/api/files/${f.id}/raw`;

function filesTab() {
  const seg = (attr: string, cur: string, items: [string, string][]) =>
    items.map(([v, label]) => `<button data-${attr}="${v}" class="${cur === v ? 'active' : ''}">${label}</button>`).join('');
  $('#main')!.innerHTML = `
    <div class="page-head">
      <h1>Files</h1><span class="badge" id="count"></span>
      <div class="spacer"></div>
      <div class="seg hide-sm">${seg('filter', filter, [['all', 'All'], ['media', 'Media'], ['docs', 'Docs'], ['other', 'Other']])}</div>
      <div class="seg">${seg('view', view, [['grid', icon('layout-grid')], ['list', icon('list')]])}</div>
    </div>
    <div class="drop" data-pick>
      <div class="ico">${icon('cloud-upload')}</div>
      <div><b style="color:var(--text)">Drop files here</b> or click to browse${state.maxUploadBytes ? ` · up to ${fmtSize(state.maxUploadBytes)} per file` : ''}</div>
    </div>
    <div id="fileView"><div class="empty">Loading…</div></div>`;
  paint();
  loadFiles();
}

async function loadFiles() {
  try {
    files = await api<FileItem[]>('GET', '/files');
    renderFiles();
  } catch (e) {
    const v = $('#fileView');
    if (v) v.innerHTML = `<div class="empty">${icon('circle-alert')}<span>${esc(errMsg(e))}</span></div>`;
    paint();
  }
}

/**
 * Thumbnail that keeps the clip's shape: the picture fits inside a 16:9 box and a blurred copy
 * fills the leftover space, so vertical phone clips and ultrawide clips aren't cropped.
 */
function thumb(f: FileItem, mini = false): string {
  const fill = (url: string) => (mini ? '' : `<div class="fill" style="background-image:url('${url}')"></div>`);
  if (f.kind === 'image') return `${fill(rawUrl(f))}<img src="${rawUrl(f)}" alt="" loading="lazy">`;
  if (f.kind === 'video') {
    // Server-made frame if ffmpeg is installed; otherwise the img errors and is swapped for a <video> (see below).
    const t = `/api/files/${f.id}/thumb.jpg`;
    return `${fill(t)}<img src="${t}" alt="" loading="lazy" data-video-fallback="${rawUrl(f)}">${mini ? '' : `<div class="play">${icon('play')}</div>`}`;
  }
  return mini ? icon(kindIcon[f.kind]) : `<div class="type-ico t-${f.kind}">${icon(kindIcon[f.kind])}</div>`;
}

// No server thumbnail: show the video's own first frame instead, and drop the blurred fill.
document.addEventListener('error', e => {
  const img = e.target as HTMLElement;
  if (!(img instanceof HTMLImageElement) || !img.dataset.videoFallback) return;
  const v = document.createElement('video');
  Object.assign(v, { src: `${img.dataset.videoFallback}#t=1`, preload: 'metadata', muted: true, playsInline: true });
  img.parentElement?.querySelector('.fill')?.remove();
  img.replaceWith(v);
}, true);

function renderFiles() {
  const el = $('#fileView');
  if (!el || tab !== 'files') return;
  const list = files.filter(f => (filter === 'all' || kindGroup[f.kind] === filter) && f.name.toLowerCase().includes(query));
  $('#count')!.textContent = `${list.length} file${list.length === 1 ? '' : 's'}`;
  const sharedIcon = (f: FileItem) =>
    (f.visibility === 'friends' ? `<span class="shared-dot" title="Friends can see this">${icon('users')}</span>` : '') +
    (f.shared ? `<span class="shared-dot" title="Has a share link">${icon('link')}</span>` : '');
  const owner = (f: FileItem) => (f.mine ? '' : ` · @${esc(f.owner)}`);

  if (!list.length) {
    el.innerHTML = `<div class="empty">${icon(files.length ? 'search' : 'cloud-upload')}<span>${files.length ? 'No files match.' : 'No files yet. Upload something to get started.'}</span></div>`;
  } else if (view === 'grid') {
    el.innerHTML = `<div class="grid">${list.map(f => `
      <div class="card" data-open="${f.id}">
        <div class="thumb">${thumb(f)}${f.name.toLowerCase().endsWith('.gif') ? '<span class="dur">GIF</span>' : ''}</div>
        <div class="meta"><div class="txt"><div class="name" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="sub">${fmtSize(f.size)} · ${fmtDate(f.createdAt)}${owner(f)}</div></div>${sharedIcon(f)}</div>
        <button class="btn icon more" data-menu="${f.id}" title="More">${icon('ellipsis')}</button>
      </div>`).join('')}</div>`;
  } else {
    el.innerHTML = `<table class="table"><thead><tr><th>Name</th><th>Size</th><th class="hide-sm">Owner</th><th class="hide-sm">Added</th><th></th></tr></thead><tbody>
      ${list.map(f => `<tr data-open="${f.id}">
        <td><div class="row-name"><div class="mini t-${f.kind}">${thumb(f, true)}</div><span class="grow" style="overflow:hidden;text-overflow:ellipsis">${esc(f.name)}</span>${sharedIcon(f)}</div></td>
        <td class="muted">${fmtSize(f.size)}</td><td class="muted hide-sm">@${esc(f.owner)}</td><td class="muted hide-sm">${fmtDate(f.createdAt)}</td>
        <td class="actions">
          ${state.allowSharing ? `<button class="btn icon ghost" data-share="${f.id}" title="Share">${icon('link')}</button>` : ''}
          <button class="btn icon ghost" data-dl="${f.id}" title="Download">${icon('download')}</button>
          <button class="btn icon ghost" data-menu="${f.id}" title="More">${icon('ellipsis')}</button></td>
      </tr>`).join('')}</tbody></table>`;
  }
  paint();
}

const findFile = (id: string) => files.find(f => f.id === id);

function download(url: string) {
  const a = document.createElement('a');
  a.href = url; a.download = '';
  document.body.appendChild(a); a.click(); a.remove();
}

function fileMenu(anchor: HTMLElement, f: FileItem) {
  menu(anchor,
    menuItem('open', 'eye', 'Open') + menuItem('page', 'arrow-right', 'Open clip page') +
    (f.mine ? menuItem('details', 'tag', 'Friends, caption & tags') : '') +
    (state.allowSharing ? menuItem('share', 'link', 'Share link') : '') +
    menuItem('dl', 'download', 'Download') + menuItem('rename', 'pencil', 'Rename') + '<hr>' +
    menuItem('delete', 'trash-2', 'Delete'),
    a => {
      if (a === 'open') openPreview(f);
      if (a === 'page') go(`/f/${f.id}`);
      if (a === 'details') detailsModal(f.id);
      if (a === 'share') openShare(f.id, f.name);
      if (a === 'dl') download(`${rawUrl(f)}?download=1`);
      if (a === 'rename') renameModal(f);
      if (a === 'delete') deleteModal(f);
    });
}

function renameModal(f: FileItem) {
  const m = formModal('Rename', field('Name', 'name', 'text', `value="${esc(f.name)}" maxlength="255"`), 'Save', async form => {
    await api('PATCH', `/files/${f.id}`, { name: val(form, 'name') });
    closeModal();
    loadFiles();
  });
  // Select the name without the extension.
  const input = $('input', m) as HTMLInputElement;
  const dot = f.name.lastIndexOf('.');
  input.setSelectionRange(0, dot > 0 ? dot : f.name.length);
}

function deleteModal(f: FileItem) {
  confirmModal('Delete file', `Delete <b>${esc(f.name)}</b>? Its share links stop working. This can't be undone.`, 'Delete', async () => {
    await api('DELETE', `/files/${f.id}`);
    toast('File deleted');
    loadFiles();
  });
}

/* ---------- preview ---------- */
function viewerHTML(kind: Kind, src: string, name: string, downloadUrl: string | null): string {
  const noPreview = (msg: string) => `<div class="none"><div class="type-ico t-${kind}">${icon(kindIcon[kind])}</div><b>${msg}</b>
    ${downloadUrl ? `<span class="muted">You can still download it.</span><a class="btn primary" href="${downloadUrl}" download>${icon('download')}Download</a>` : ''}</div>`;
  switch (kind) {
    case 'image': return `<img src="${src}" alt="${esc(name)}">`;
    case 'video': return `<video src="${src}" controls autoplay playsinline></video>`;
    case 'audio': return `<div class="audio"><div class="disc t-audio">${icon('music')}</div><audio src="${src}" controls autoplay></audio></div>`;
    case 'pdf': return `<iframe src="${src}" title="${esc(name)}"></iframe>`;
    case 'text': return `<div class="empty">Loading…</div>`;
    default: return noPreview('No preview for this file type');
  }
}

/** Wires up text loading and playback-error fallbacks inside a viewer element. */
function wireViewer(el: HTMLElement, kind: Kind, src: string, downloadUrl: string | null) {
  const fallback = () => {
    el.innerHTML = `<div class="none"><div class="type-ico t-${kind}">${icon(kindIcon[kind])}</div><b>Can't preview this file in the browser</b>
      ${downloadUrl ? `<a class="btn primary" href="${downloadUrl}" download>${icon('download')}Download</a>` : ''}</div>`;
    paint();
  };
  el.querySelector('video, audio, img')?.addEventListener('error', fallback);
  if (kind === 'text') {
    const LIMIT = 512 * 1024;
    fetch(src, { headers: { Range: `bytes=0-${LIMIT - 1}` } }).then(async r => {
      if (!r.ok) throw new Error();
      const text = await r.text();
      const total = Number(r.headers.get('Content-Range')?.split('/')[1] ?? text.length);
      el.innerHTML = '<pre></pre>';
      el.querySelector('pre')!.textContent = text;
      if (total > LIMIT) el.insertAdjacentHTML('afterend', `<div class="note">Showing the first 512 KB of ${fmtSize(total)}. Download to see the whole file.</div>`);
    }).catch(fallback);
  }
}

function openPreview(f: FileItem) {
  const dl = `${rawUrl(f)}?download=1`;
  const m = modal(`
    <div class="modal-head"><div class="row-name grow"><div class="mini t-${f.kind}">${icon(kindIcon[f.kind])}</div><h2 title="${esc(f.name)}">${esc(f.name)}</h2></div>
      ${state.allowSharing ? `<button class="btn" data-share="${f.id}">${icon('link')}<span class="lbl">Share</span></button>` : ''}
      <a class="btn" href="${dl}" download>${icon('download')}<span class="lbl">Download</span></a>
      <button class="btn icon ghost" data-menu="${f.id}" title="More">${icon('ellipsis')}</button>
      <button class="btn icon ghost" data-close>${icon('x')}</button></div>
    <div class="viewer">${viewerHTML(f.kind, rawUrl(f), f.name, dl)}</div>
    <div class="details"><span>${icon('hard-drive')}${fmtSize(f.size)}</span><span>${icon('calendar')}${fmtDate(f.createdAt)}</span>
      <span>${icon('user')}@${esc(f.owner)}</span>${f.visibility === 'friends' ? `<span>${icon('users')}Friends</span>` : `<span>${icon('lock')}Private</span>`}
      ${f.shared ? `<span>${icon('link')}Share link</span>` : ''}<span class="grow"></span><a href="/f/${f.id}" data-go="/f/${f.id}">Open clip page</a></div>
      ${f.description ? `<div class="caption">${richText(f.description)}</div>` : ''}`, 'wide');
  paint();
  wireViewer($('.viewer', m)!, f.kind, rawUrl(f), dl);
}

/* ---------- share dialog ---------- */
const shareUrl = (slug: string) => `${state.publicUrl || location.origin}/s/${slug}`;

function openShare(fileId: string, name: string) {
  const expiry = state.defaultExpiryDays;
  const opt = (d: number, label: string) => `<option value="${d}" ${d === expiry ? 'selected' : ''}>${label}</option>`;
  const m = formModal(`Share “${name}”`, `
    <div id="links"><div class="muted">Loading links…</div></div>
    <label class="field">Expires<select class="input" name="expires">${opt(0, 'Never')}${opt(1, 'In 1 day')}${opt(7, 'In 7 days')}${opt(30, 'In 30 days')}</select></label>
    <label class="field">Password <input class="input" name="password" type="password" autocomplete="new-password" placeholder="Optional"></label>
    <div class="opt"><div class="txt"><b>Allow download</b><small>Turn off for view-only</small></div>${switchEl('dl', true)}</div>`,
    'Create link',
    async form => {
      const s = await api<Share>('POST', `/files/${fileId}/shares`, {
        expiresDays: Number(val(form, 'expires')), password: val(form, 'password'), allowDownload: isOn(form, 'dl'),
      });
      (form.elements.namedItem('password') as HTMLInputElement).value = '';
      await copy(shareUrl(s.slug), 'Link created and copied');
      loadLinks();
      const f = findFile(fileId);
      if (f && !f.shared) { f.shared = true; renderFiles(); }
    });
  m.querySelector('.modal-foot [data-close]')!.textContent = 'Close';

  async function loadLinks() {
    const box = $('#links', m);
    if (!box) return;
    try {
      const links = await api<Share[]>('GET', `/files/${fileId}/shares`);
      box.innerHTML = links.length ? `<div class="muted" style="font-size:12px;margin-bottom:6px">Active links</div><div class="existing">${links.map(s => `
        <div class="item">${icon(s.hasPassword ? 'lock' : 'link')}
          <div class="grow"><code>/s/${s.slug}</code><div class="muted" style="font-size:12px">${s.views} views · ${s.downloads} downloads · expires ${fmtExpiry(s.expiresAt).toLowerCase()}${s.allowDownload ? '' : ' · view only'}</div></div>
          <button type="button" class="btn icon ghost" data-copy-link="${s.slug}" title="Copy">${icon('copy')}</button>
          <button type="button" class="btn icon ghost" data-revoke="${s.slug}" title="Revoke">${icon('trash-2')}</button></div>`).join('')}</div>`
        : `<p class="muted" style="margin:0">No links yet. Anyone with a link can open this file.</p>`;
      paint();
    } catch (e) { box.textContent = errMsg(e); }
  }
  m.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const c = t.closest<HTMLElement>('[data-copy-link]');
    const r = t.closest<HTMLElement>('[data-revoke]');
    if (c) copy(shareUrl(c.dataset.copyLink!), 'Link copied');
    if (r) {
      try { await api('DELETE', `/shares/${r.dataset.revoke}`); toast('Link revoked', 'trash-2'); loadLinks(); if (tab === 'files') loadFiles(); } catch (x) { fail(x); }
    }
  });
  loadLinks();
}

/* ---------- uploads ---------- */
const picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
picker.onchange = () => { uploadDialog([...(picker.files ?? [])]); picker.value = ''; };

interface UploadDetails { visibility: Visibility; description: string; tags: number[] }
interface Upload { file: File; row: HTMLElement; done: boolean; details: UploadDetails }
const queue: Upload[] = [];
let uploading = false;

function tray(): HTMLElement {
  let t = $('.tray');
  if (!t) {
    t = document.createElement('div');
    t.className = 'tray';
    t.innerHTML = `<div class="tray-head">${icon('upload')}<span id="trayTitle"></span><button class="btn icon ghost" id="trayClose">${icon('x')}</button></div><div id="trayList"></div>`;
    document.body.appendChild(t);
    $('#trayClose', t)!.onclick = () => { if (!uploading) { t!.remove(); queue.length = 0; } };
    paint();
  }
  return t;
}
function updateTrayTitle() {
  const left = queue.filter(u => !u.done).length;
  $('#trayTitle')!.textContent = left ? `Uploading ${left} file${left === 1 ? '' : 's'}` : 'Uploads finished';
}

function enqueue(list: File[], details: UploadDetails) {
  if (!list.length || !state?.user) return;
  const t = tray();
  for (const file of list) {
    const row = document.createElement('div');
    row.className = 'up';
    row.innerHTML = `<div class="row"><span class="n"></span><span class="muted p">Waiting</span></div><div class="bar"><i></i></div>`;
    row.querySelector('.n')!.textContent = file.name;
    $('#trayList', t)!.appendChild(row);
    queue.push({ file, row, done: false, details });
  }
  updateTrayTitle();
  if (!uploading) runQueue();
}

async function runQueue() {
  uploading = true;
  let u: Upload | undefined;
  while ((u = queue.find(x => !x.done))) {
    const label = u.row.querySelector('.p') as HTMLElement;
    const bar = u.row.querySelector('.bar i') as HTMLElement;
    try {
      const id = await uploadOne(u.file, p => { bar.style.width = `${p}%`; label.textContent = `${Math.round(p)}%`; });
      const d = u.details;
      if (d.visibility !== 'private' || d.description || d.tags.length) await api('PATCH', `/files/${id}`, d);
      label.textContent = 'Done';
      bar.style.width = '100%';
    } catch (e) {
      label.textContent = 'Failed';
      u.row.insertAdjacentHTML('beforeend', `<div class="err">${esc(errMsg(e))}</div>`);
    }
    u.done = true;
    updateTrayTitle();
    if (tab === 'files') loadFiles();
  }
  uploading = false;
}

function uploadOne(file: File, onProgress: (pct: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/files?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('X-Requested-With', 'fetch');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress((e.loaded / e.total) * 100); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(JSON.parse(xhr.responseText).id);
      let msg = `Upload failed (${xhr.status})`;
      try { msg = JSON.parse(xhr.responseText).error || msg; } catch { /* not JSON */ }
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error('Network error'));
    xhr.send(file);
  });
}

// Drag and drop anywhere while signed in.
let dragDepth = 0;
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
const canDrop = () => !!state?.user && !state.user.mustChangePassword && !!$('header.top');
document.addEventListener('dragenter', e => { if (hasFiles(e) && canDrop()) { dragDepth++; document.body.classList.add('dropping'); } });
document.addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dropping'); } });
document.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dropping');
  if (canDrop()) uploadDialog([...(e.dataTransfer?.files ?? [])]);
});

/* =========================================================================================
   Shared tab
   ========================================================================================= */
async function sharedTab() {
  const main = $('#main')!;
  main.innerHTML = `<div class="page-head"><h1>Shared links</h1><span class="badge" id="count"></span></div><div id="sharedView"><div class="empty">Loading…</div></div>`;
  try {
    const links = await api<Share[]>('GET', '/shares');
    $('#count')!.textContent = `${links.length} active`;
    $('#sharedView')!.innerHTML = links.length ? `<table class="table">
      <thead><tr><th>File</th><th class="hide-sm">Link</th><th class="hide-sm">Expires</th><th>Views</th><th class="hide-sm">Downloads</th><th></th></tr></thead>
      <tbody>${links.map(s => `<tr data-share="${s.fileId}" data-name="${esc(s.name)}">
        <td><div class="row-name"><div class="mini t-${s.kind}">${icon(kindIcon[s.kind!])}</div>${esc(s.name)}
          ${s.hasPassword ? `<span class="badge">${icon('lock')}Password</span>` : ''}${s.allowDownload ? '' : '<span class="badge">View only</span>'}</div></td>
        <td class="hide-sm"><code class="muted">/s/${s.slug}</code></td><td class="muted hide-sm">${fmtExpiry(s.expiresAt)}</td>
        <td class="muted">${s.views}</td><td class="muted hide-sm">${s.downloads}</td>
        <td class="actions"><button class="btn icon ghost" data-copy-link="${s.slug}" title="Copy">${icon('copy')}</button>
          <button class="btn icon ghost" data-revoke="${s.slug}" title="Revoke">${icon('trash-2')}</button></td></tr>`).join('')}</tbody></table>`
      : `<div class="empty">${icon('link')}<span>No active share links. Open a file and choose Share to make one.</span></div>`;
    paint();
  } catch (e) { fail(e); }

  main.onclick = async e => {
    const t = e.target as HTMLElement;
    const c = t.closest<HTMLElement>('[data-copy-link]');
    const r = t.closest<HTMLElement>('[data-revoke]');
    if (c) { e.stopPropagation(); return copy(shareUrl(c.dataset.copyLink!), 'Link copied'); }
    if (r) {
      e.stopPropagation();
      try { await api('DELETE', `/shares/${r.dataset.revoke}`); toast('Link revoked', 'trash-2'); sharedTab(); } catch (x) { fail(x); }
    }
  };
}

/* =========================================================================================
   Admin dashboard
   ========================================================================================= */
let adminSection: 'users' | 'invites' | 'settings' = 'users';
let users: AdminUser[] = [];

function adminTab() {
  const s = (id: typeof adminSection, label: string) => `<button data-section="${id}" class="${adminSection === id ? 'active' : ''}">${label}</button>`;
  $('#main')!.innerHTML = `
    <button class="btn ghost" style="margin:-6px 0 10px -10px" data-go="/">${icon('arrow-left')}Back to files</button>
    <div class="page-head"><h1>Admin dashboard</h1><div class="spacer"></div>
      <div class="seg">${s('users', 'Users')}${s('invites', 'Invites')}${s('settings', 'Settings')}</div></div>
    <div class="stats" id="stats"></div>
    <div id="adminBody" style="margin-top:28px"></div>`;
  paint();
  loadStats();
  renderAdminSection();
}

async function loadStats() {
  try {
    const s = await api<{ users: number; files: number; usedBytes: number; activeShares: number; disk: { free: number; total: number } | null }>('GET', '/admin/stats');
    const pct = s.disk ? Math.min(100, ((s.disk.total - s.disk.free) / s.disk.total) * 100) : 0;
    $('#stats')!.innerHTML = `
      <div class="stat"><span class="muted">Users</span><b>${s.users}</b></div>
      <div class="stat"><span class="muted">Files</span><b>${s.files.toLocaleString()}</b></div>
      <div class="stat"><span class="muted">Storage used</span><b>${fmtSize(s.usedBytes)}</b>
        ${s.disk ? `<div class="bar"><i style="width:${pct}%"></i></div><small class="muted">${fmtSize(s.disk.free)} free of ${fmtSize(s.disk.total)}</small>` : ''}</div>
      <div class="stat"><span class="muted">Active share links</span><b>${s.activeShares}</b></div>`;
  } catch (e) { fail(e); }
}

function renderAdminSection() {
  document.querySelectorAll<HTMLElement>('[data-section]').forEach(b => b.classList.toggle('active', b.dataset.section === adminSection));
  if (adminSection === 'users') usersSection();
  else if (adminSection === 'invites') invitesSection();
  else settingsSection();
}

/* ---------- users ---------- */
async function usersSection() {
  const body = $('#adminBody')!;
  body.innerHTML = `<div class="page-head" style="margin-bottom:12px"><h2 class="h2">Users</h2><div class="spacer"></div>
    <button class="btn primary" id="addUser">${icon('user-plus')}<span class="lbl">Add user</span></button></div><div id="userTable"></div>`;
  paint();
  $('#addUser')!.onclick = addUserModal;
  try { users = await api<AdminUser[]>('GET', '/admin/users'); } catch (e) { return fail(e); }
  const me = state.user!.id;
  const status = (u: AdminUser) => (u.disabled ? 'Disabled' : u.mustChangePassword ? 'Must change password' : 'Active');
  $('#userTable', body)!.innerHTML = `<table class="table">
    <thead><tr><th>User</th><th>Role</th><th class="hide-sm">Storage</th><th class="hide-sm">Status</th><th></th></tr></thead>
    <tbody>${users.map(u => `<tr style="cursor:default">
      <td><div class="user-cell">${avatar(u, 32)}
        <div><div>${esc(u.displayName)}${u.id === me ? ' <span class="muted">(you)</span>' : ''}</div><div class="muted" style="font-size:12px">@${esc(u.username)}</div></div></div></td>
      <td><span class="badge ${u.role === 'admin' ? 'accent' : ''}">${u.role === 'admin' ? icon('shield') : ''}${u.role}</span></td>
      <td class="muted hide-sm">${fmtSize(u.usedBytes)}${u.quotaBytes ? ` of ${fmtSize(u.quotaBytes)}` : ''}</td>
      <td class="hide-sm"><span class="badge">${status(u)}</span></td>
      <td class="actions"><button class="btn icon ghost" data-umenu="${u.id}" title="Actions">${icon('ellipsis')}</button></td></tr>`).join('')}</tbody></table>`;
  paint();
}

function userMenu(anchor: HTMLElement, u: AdminUser) {
  const self = u.id === state.user!.id;
  menu(anchor, self ? menuItem('quota', 'hard-drive', 'Set storage limit') :
    (u.role === 'admin' ? menuItem('role', 'user', 'Make regular user') : menuItem('role', 'shield', 'Make admin')) +
    menuItem('reset', 'key-round', 'Reset password') +
    menuItem('quota', 'hard-drive', 'Set storage limit') +
    (u.disabled ? menuItem('enable', 'user-check', 'Enable account') : menuItem('disable', 'user-x', 'Disable account')) + '<hr>' +
    menuItem('delete', 'trash-2', 'Delete user and files'),
    async a => {
      const patch = (b: object) => api<{ tempPassword?: string }>('PATCH', `/admin/users/${u.id}`, b);
      try {
        if (a === 'role') { await patch({ role: u.role === 'admin' ? 'user' : 'admin' }); toast('Role updated'); }
        if (a === 'enable') { await patch({ disabled: false }); toast('Account enabled'); }
        if (a === 'disable') { await patch({ disabled: true }); toast('Account disabled'); }
        if (a === 'reset') {
          const r = await patch({ resetPassword: true });
          showSecret('Temporary password', `Give this to <b>@${esc(u.username)}</b>. They'll be asked to choose a new password when they sign in.`, r.tempPassword!);
        }
        if (a === 'quota') return quotaModal(u);
        if (a === 'delete') {
          return confirmModal('Delete user', `Delete <b>@${esc(u.username)}</b> and all ${esc(fmtSize(u.usedBytes))} of their files? This can't be undone.`, 'Delete', async () => {
            await api('DELETE', `/admin/users/${u.id}`);
            toast('User deleted');
            usersSection(); loadStats();
          });
        }
        usersSection();
      } catch (e) { fail(e); }
    });
}

function quotaModal(u: AdminUser) {
  formModal(`Storage limit for @${u.username}`,
    field('Limit in GB (0 = no limit)', 'gb', 'number', `min="0" step="0.5" value="${u.quotaBytes ? +(u.quotaBytes / GB).toFixed(2) : 0}"`),
    'Save',
    async form => {
      await api('PATCH', `/admin/users/${u.id}`, { quotaBytes: Math.round(Number(val(form, 'gb')) * GB) });
      closeModal(); toast('Storage limit saved'); usersSection();
    });
}

function addUserModal() {
  const m = formModal('Add user', `
    ${field('Name', 'displayName', 'text', 'placeholder="Optional"')}
    ${field('Username', 'username', 'text', 'autocapitalize="none" autocomplete="off"')}
    <label class="field">Temporary password
      <div class="linkbox"><input class="input" name="password" value="${randomPassword()}" autocomplete="off">
      <button type="button" class="btn icon" id="regen" title="Generate">${icon('refresh-cw')}</button></div></label>
    <label class="field">Role<select class="input" name="role"><option value="user">User</option><option value="admin">Admin</option></select></label>
    <div class="opt"><div class="txt"><b>Require password change</b><small>On first sign-in</small></div>${switchEl('mustChange', true)}</div>`,
    'Create user',
    async form => {
      const username = val(form, 'username'), password = val(form, 'password');
      await api('POST', '/admin/users', {
        displayName: val(form, 'displayName'), username, password, role: val(form, 'role'), mustChangePassword: isOn(form, 'mustChange'),
      });
      usersSection(); loadStats();
      showSecret('User created', 'Send these sign-in details to the new user.',
        `${state.publicUrl || location.origin}\nUsername: ${username}\nPassword: ${password}`);
    });
  $('#regen', m)!.onclick = () => { (m.querySelector('[name=password]') as HTMLInputElement).value = randomPassword(); };
}

/* ---------- invites ---------- */
const inviteUrl = (token: string) => `${state.publicUrl || location.origin}/invite/${token}`;

async function invitesSection() {
  const body = $('#adminBody')!;
  body.innerHTML = `<div class="page-head" style="margin-bottom:12px"><h2 class="h2">Invite links</h2><div class="spacer"></div>
    <button class="btn primary" id="newInvite">${icon('mail-plus')}<span class="lbl">New invite</span></button></div><div id="inviteTable"></div>`;
  paint();
  $('#newInvite')!.onclick = newInviteModal;
  let invites: Invite[];
  try { invites = await api<Invite[]>('GET', '/admin/invites'); } catch (e) { return fail(e); }
  const status = (i: Invite) => (i.usedBy ? `Used by @${esc(i.usedBy)}` : i.usedAt ? 'Used' : i.expiresAt < Date.now() ? 'Expired' : 'Unused');
  const open = (i: Invite) => !i.usedAt && i.expiresAt > Date.now();
  $('#inviteTable', body)!.innerHTML = invites.length ? `<table class="table">
    <thead><tr><th>Link</th><th>Role</th><th class="hide-sm">Expires</th><th class="hide-sm">Status</th><th></th></tr></thead>
    <tbody>${invites.map(i => `<tr style="cursor:default">
      <td><code class="${open(i) ? '' : 'muted'}">/invite/${i.token}</code></td><td><span class="badge">${esc(i.role)}</span></td>
      <td class="muted hide-sm">${open(i) ? fmtExpiry(i.expiresAt) : '—'}</td><td class="hide-sm"><span class="badge">${status(i)}</span></td>
      <td class="actions">${open(i) ? `<button class="btn icon ghost" data-copy-invite="${i.token}" title="Copy">${icon('copy')}</button>` : ''}
        <button class="btn icon ghost" data-del-invite="${i.token}" title="${open(i) ? 'Revoke' : 'Remove'}">${icon('trash-2')}</button></td></tr>`).join('')}</tbody></table>`
    : `<div class="empty">${icon('mail-plus')}<span>No invites yet. An invite link lets one person create their own account.</span></div>`;
  paint();
}

function newInviteModal() {
  formModal('New invite link', `
    <p class="muted" style="margin:0">Anyone with this link can create one account. It works once.</p>
    <div class="split">
      <label class="field">Role<select class="input" name="role"><option value="user">User</option><option value="admin">Admin</option></select></label>
      <label class="field">Expires<select class="input" name="days"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="30">30 days</option></select></label>
    </div>`,
    'Create link',
    async form => {
      const r = await api<{ token: string }>('POST', '/admin/invites', { role: val(form, 'role'), expiresDays: Number(val(form, 'days')) });
      invitesSection();
      showSecret('Invite link', 'Send this link to the person you want to invite.', inviteUrl(r.token));
    });
}

/* ---------- settings ---------- */
async function settingsSection() {
  const body = $('#adminBody')!;
  let s: Settings;
  try { s = await api<Settings>('GET', '/admin/settings'); } catch (e) { return fail(e); }
  const gb = (b: number) => (b ? +(b / GB).toFixed(2) : 0);
  const opt = (d: number, label: string) => `<option value="${d}" ${d === s.defaultExpiryDays ? 'selected' : ''}>${label}</option>`;
  body.innerHTML = `<h2 class="h2" style="margin-bottom:12px">Settings</h2>
    <form class="panel" id="settingsForm">
      ${field('Public URL', 'publicUrl', 'url', `value="${esc(s.publicUrl)}" placeholder="${esc(location.origin)}"`)}
      <small class="muted" style="margin-top:-10px">Used to build share and invite links. Leave empty to use the address in the browser.</small>
      <div class="split">
        ${field('Max upload size (GB, 0 = no limit)', 'maxUpload', 'number', `min="0" step="0.5" value="${gb(s.maxUploadBytes)}"`)}
        <label class="field">Default link expiry<select class="input" name="expiry">${opt(0, 'Never')}${opt(1, '1 day')}${opt(7, '7 days')}${opt(30, '30 days')}</select></label>
      </div>
      ${field('Storage limit for new users (GB, 0 = no limit)', 'quota', 'number', `min="0" step="0.5" value="${gb(s.defaultQuotaBytes)}"`)}
      <div class="opt"><div class="txt"><b>Allow share links</b><small>Turn off to keep every file private to signed-in users</small></div>${switchEl('allowSharing', s.allowSharing)}</div>
      <div class="opt"><div class="txt"><b>Admins can see all files</b><small>Otherwise each user, admins included, only sees their own</small></div>${switchEl('adminSeesAll', s.adminSeesAll)}</div>
      <div class="error"></div>
      <div style="display:flex;justify-content:flex-end"><button class="btn primary">Save changes</button></div>
    </form>`;
  paint();
  const form = $('#settingsForm') as unknown as HTMLFormElement;
  form.onsubmit = async e => {
    e.preventDefault();
    try {
      await api('PUT', '/admin/settings', {
        publicUrl: val(form, 'publicUrl'),
        maxUploadBytes: Math.round(Number(val(form, 'maxUpload')) * GB),
        defaultExpiryDays: Number(val(form, 'expiry')),
        defaultQuotaBytes: Math.round(Number(val(form, 'quota')) * GB),
        allowSharing: isOn(form, 'allowSharing'),
        adminSeesAll: isOn(form, 'adminSeesAll'),
      });
      $('.error', form)!.textContent = '';
      toast('Settings saved');
      state = await api<AppState>('GET', '/state');
    } catch (x) { $('.error', form)!.textContent = errMsg(x); }
  };
}

/* =========================================================================================
   Public share page
   ========================================================================================= */
async function sharePage(slug: string) {
  const shell = (inner: string) => {
    root.innerHTML = `<div class="public"><header><span></span>${themeBtn()}</header>${inner}</div>`;
    paint();
  };
  let info: { locked: boolean; name: string; size: number; kind: Kind; allowDownload: boolean; expiresAt: number | null; sharedBy: string | null };
  try {
    info = await api('GET', `/s/${slug}`);
  } catch (e) {
    return shell(`<div class="file-box"><div class="empty">${icon('link')}<b style="color:var(--text)">Link unavailable</b><span>${esc(errMsg(e))}</span></div></div>`);
  }

  if (info.locked) {
    shell(`<div class="center" style="min-height:60vh"><form class="auth"><div class="card-box">
      <div><h1>${icon('lock')} Password required</h1><p class="muted">Enter the password to open this file.</p></div>
      ${field('Password', 'password', 'password', 'autocomplete="off"')}
      <div class="error"></div>
      <button class="btn primary" style="justify-content:center">Open ${icon('arrow-right')}</button></div></form></div>`);
    const form = $('form', root) as unknown as HTMLFormElement;
    form.querySelector('input')!.focus();
    form.onsubmit = async e => {
      e.preventDefault();
      try { await api('POST', `/s/${slug}/unlock`, { password: val(form, 'password') }); sharePage(slug); } catch (x) { $('.error', form)!.textContent = errMsg(x); }
    };
    return;
  }

  const src = `/api/s/${slug}/raw`;
  const dl = info.allowDownload ? `/api/s/${slug}/download` : null;
  const meta = [fmtSize(info.size), info.sharedBy ? `shared by @${esc(info.sharedBy)}` : '', info.expiresAt ? `expires ${fmtExpiry(info.expiresAt)}` : '']
    .filter(Boolean).join(' · ');
  document.title = info.name;
  shell(`<div class="file-box">
      <div class="viewer">${viewerHTML(info.kind, src, info.name, dl)}</div>
      <div class="file-bar">
        <div class="type-ico t-${info.kind}" style="width:40px;height:40px;border-radius:10px;display:grid;place-items:center">${icon(kindIcon[info.kind])}</div>
        <div class="txt"><b>${esc(info.name)}</b><span class="muted">${meta}</span></div>
        ${dl ? `<a class="btn primary" href="${dl}" download>${icon('download')}<span class="lbl">Download</span></a>` : ''}
      </div></div>`);
  wireViewer($('.viewer', root)!, info.kind, src, dl);
}

/* =========================================================================================
   Upload options, clip details, tagging
   ========================================================================================= */
let friendsCache: UserCard[] | null = null;
async function myFriends(): Promise<UserCard[]> {
  friendsCache ??= (await api<{ friends: UserCard[] }>('GET', '/friends')).friends;
  return friendsCache;
}

const visibilityField = (v: Visibility) => `
  <label class="field">Who can see it
    <select class="input" name="visibility">
      <option value="private" ${v === 'private' ? 'selected' : ''}>Only me</option>
      <option value="friends" ${v === 'friends' ? 'selected' : ''}>My friends</option>
    </select></label>`;
const captionField = (text: string) => `
  <label class="field">Caption<textarea class="input textarea" name="description" maxlength="1000" placeholder="Optional. Type @username to link someone.">${esc(text)}</textarea></label>`;

/** Friend checkboxes, filled in once the list loads. Tagged friends can always see the clip. */
async function fillTagPicker(m: HTMLElement, selected: Set<number>) {
  const box = $('#tagPick', m)!;
  try {
    const list = await myFriends();
    box.innerHTML = list.length
      ? `<div class="pick">${list.map(f => `<label class="pick-item"><input type="checkbox" name="tag" value="${f.id}" ${selected.has(f.id) ? 'checked' : ''}>
          ${avatar(f, 24)}<span>${esc(f.displayName)}</span></label>`).join('')}</div>
        <small class="muted">Tagged friends get a notification and can always see the clip.</small>`
      : `<small class="muted">Add friends to tag them in clips.</small>`;
  } catch (e) { box.textContent = errMsg(e); }
}
const pickedTags = (form: HTMLFormElement) =>
  [...form.querySelectorAll<HTMLInputElement>('input[name=tag]:checked')].map(i => Number(i.value));

function uploadDialog(list: File[]) {
  if (!list.length) return;
  const last = (localStorage.getItem('fs-visibility') as Visibility) || 'private';
  const names = list.length === 1 ? esc(list[0].name) : `${list.length} files`;
  const m = formModal('Upload', `
    <p class="muted" style="margin:0">${names}</p>
    ${visibilityField(last)}
    ${captionField('')}
    <div class="field">Tag friends<div id="tagPick"><small class="muted">Loading friends…</small></div></div>`,
    'Upload',
    async form => {
      const visibility = val(form, 'visibility') as Visibility;
      localStorage.setItem('fs-visibility', visibility);
      enqueue(list, { visibility, description: val(form, 'description'), tags: pickedTags(form) });
      closeModal();
    });
  fillTagPicker(m, new Set());
}

async function detailsModal(id: string) {
  let c: ClipDetail;
  try { c = await api<ClipDetail>('GET', `/files/${id}`); } catch (e) { return fail(e); }
  const m = formModal(`“${c.name}”`, `
    ${visibilityField(c.visibility)}
    ${captionField(c.description)}
    ${c.isOwner ? `<div class="field">Tag friends<div id="tagPick"><small class="muted">Loading friends…</small></div></div>` : ''}`,
    'Save',
    async form => {
      await api('PATCH', `/files/${id}`, {
        visibility: val(form, 'visibility'), description: val(form, 'description'),
        ...(c.isOwner ? { tags: pickedTags(form) } : {}),
      });
      closeModal();
      toast('Saved');
      if (tab === 'files') loadFiles(); else route();
    });
  if (c.isOwner) fillTagPicker(m, new Set(c.tags.map(t => t.id)));
}

/* =========================================================================================
   Clip cards (feed, profiles)
   ========================================================================================= */
function clipGrid(list: Clip[], empty: string): string {
  if (!list.length) return `<div class="empty">${empty}</div>`;
  return `<div class="grid">${list.map(c => `
    <a class="card clip" href="/f/${c.id}" data-go="/f/${c.id}">
      <div class="thumb">${thumb(c as unknown as FileItem)}</div>
      <div class="meta">${avatar(c.owner, 24)}<div class="txt"><div class="name" title="${esc(c.name)}">${esc(c.name)}</div>
        <div class="sub">${esc(c.owner.displayName)} · ${fmtDate(c.createdAt)}</div></div></div>
    </a>`).join('')}</div>`;
}

/* =========================================================================================
   Friends page
   ========================================================================================= */
async function friendsPage() {
  const main = $('#main')!;
  main.innerHTML = `<div class="empty">Loading…</div>`;
  let data: { friends: UserCard[]; incoming: UserCard[]; outgoing: UserCard[] };
  let feed: Clip[];
  try {
    [data, feed] = await Promise.all([api('GET', '/friends'), api<Clip[]>('GET', '/feed')]);
  } catch (e) { return fail(e); }
  friendsCache = data.friends;
  const person = (u: UserCard, actions: string) => `
    <div class="person"><a href="/u/${esc(u.username)}" data-go="/u/${esc(u.username)}" class="row grow">${avatar(u, 36)}
      <div class="txt"><b>${esc(u.displayName)}</b><small class="muted">@${esc(u.username)}</small></div></a>${actions}</div>`;
  const act = (u: UserCard, a: string, label: string, primary = false) =>
    `<button class="btn small ${primary ? 'primary' : ''}" data-friend="${esc(u.username)}" data-act="${a}">${label}</button>`;

  main.innerHTML = `
    <div class="page-head"><h1>Friends</h1><span class="badge">${data.friends.length}</span></div>
    <div class="friends-layout">
      <section>
        <h2 class="h2">From your friends</h2>
        <p class="muted small-gap">Clips your friends shared with friends, and clips you're tagged in.</p>
        ${clipGrid(feed, `${icon('users')}<span>Nothing yet. When friends share clips with friends, they show up here.</span>`)}
      </section>
      <aside class="side">
        <div class="panel tight">
          <label class="field">Add a friend<div class="search" style="width:100%">${icon('search')}<input class="input" id="findUser" placeholder="Search by name" autocomplete="off"></div></label>
          <div id="findResults"></div>
        </div>
        ${data.incoming.length ? `<div class="panel tight"><h2 class="h2">Requests</h2>
          ${data.incoming.map(u => person(u, act(u, 'accept', 'Accept', true) + act(u, 'remove', 'Decline'))).join('')}</div>` : ''}
        <div class="panel tight"><h2 class="h2">Your friends</h2>
          ${data.friends.length ? data.friends.map(u => person(u, '')).join('') : '<small class="muted">No friends yet. Search above to add someone.</small>'}</div>
        ${data.outgoing.length ? `<div class="panel tight"><h2 class="h2">Sent requests</h2>
          ${data.outgoing.map(u => person(u, act(u, 'remove', 'Cancel'))).join('')}</div>` : ''}
      </aside>
    </div>`;
  paint();

  const known = new Map<string, string>();
  data.friends.forEach(u => known.set(u.username, 'friends'));
  data.incoming.forEach(u => known.set(u.username, 'incoming'));
  data.outgoing.forEach(u => known.set(u.username, 'outgoing'));
  let timer = 0;
  $('#findUser')!.oninput = e => {
    clearTimeout(timer);
    const q = (e.target as HTMLInputElement).value.trim();
    timer = window.setTimeout(async () => {
      const box = $('#findResults');
      if (!box) return;
      if (!q) { box.innerHTML = ''; return; }
      const found = await api<UserCard[]>('GET', `/users?q=${encodeURIComponent(q)}`).catch(() => []);
      box.innerHTML = found.length ? found.map(u => {
        const rel = known.get(u.username);
        const a = rel === 'friends' ? '<small class="muted">Friends</small>' : rel === 'outgoing' ? '<small class="muted">Requested</small>'
          : rel === 'incoming' ? act(u, 'accept', 'Accept', true) : act(u, 'add', 'Add', true);
        return person(u, a);
      }).join('') : '<small class="muted">No one found.</small>';
      paint();
    }, 200);
  };
}

async function friendAction(username: string, act: string) {
  try {
    if (act === 'add' || act === 'accept') await api('POST', `/friends/${encodeURIComponent(username)}`);
    else await api('DELETE', `/friends/${encodeURIComponent(username)}`);
    friendsCache = null;
    toast(act === 'add' ? 'Friend request sent' : act === 'accept' ? 'You are now friends' : 'Done');
    route();
  } catch (e) { fail(e); }
}

/* =========================================================================================
   Profile page (/u/:username)
   ========================================================================================= */
async function profilePage(username: string) {
  const main = $('#main')!;
  main.innerHTML = `<div class="empty">Loading…</div>`;
  let p: { user: UserCard; joinedAt: number; relation: string; hasDiscord: boolean; friendCount: number; clips: Clip[]; tagged: Clip[] };
  try { p = await api('GET', `/users/${encodeURIComponent(username)}`); } catch (e) {
    main.innerHTML = `<div class="empty">${icon('user')}<b style="color:var(--text)">No such user</b><span>${esc(errMsg(e))}</span></div>`;
    return paint();
  }
  const u = p.user;
  const btn = (a: string, label: string, ic: string, primary = false) =>
    `<button class="btn ${primary ? 'primary' : ''}" data-friend="${esc(u.username)}" data-act="${a}">${icon(ic)}${label}</button>`;
  const actions = {
    self: `<button class="btn" id="editProfile">${icon('settings')}Edit profile</button>`,
    friends: `<button class="btn" id="unfriend">${icon('user-check')}Friends</button>`,
    outgoing: btn('remove', 'Cancel request', 'clock'),
    incoming: btn('accept', 'Accept request', 'user-plus', true) + btn('remove', 'Decline', 'x'),
    none: btn('add', 'Add friend', 'user-plus', true),
  }[p.relation] ?? '';
  document.title = u.displayName;
  main.innerHTML = `
    <div class="profile-head">
      ${avatar(u, 96)}
      <div class="grow"><h1>${esc(u.displayName)}</h1>
        <div class="muted">@${esc(u.username)} · ${p.friendCount} friend${p.friendCount === 1 ? '' : 's'} · joined ${fmtDate(p.joinedAt)}${p.hasDiscord ? ` · ${DISCORD_SVG}` : ''}</div></div>
      <div class="row">${actions}</div>
    </div>
    <h2 class="h2" style="margin:28px 0 12px">Clips</h2>
    ${clipGrid(p.clips, p.relation === 'self' ? 'No clips yet.' : p.relation === 'friends' ? 'No clips shared with friends yet.' : 'Become friends to see clips they share with friends.')}
    ${p.tagged.length ? `<h2 class="h2" style="margin:28px 0 12px">Tagged in</h2>${clipGrid(p.tagged, '')}` : ''}`;
  paint();
  const edit = $('#editProfile');
  if (edit) edit.onclick = settingsModal;
  const unf = $('#unfriend');
  if (unf) unf.onclick = () => confirmModal('Remove friend', `Remove <b>${esc(u.displayName)}</b> from your friends?`, 'Remove', async () => {
    await api('DELETE', `/friends/${encodeURIComponent(u.username)}`);
    friendsCache = null;
    route();
  });
}

/* =========================================================================================
   Clip page (/f/:id)
   ========================================================================================= */
async function clipPage(id: string) {
  const main = $('#main')!;
  main.innerHTML = `<div class="empty">Loading…</div>`;
  let c: ClipDetail;
  try { c = await api<ClipDetail>('GET', `/files/${id}`); } catch (e) {
    main.innerHTML = `<div class="empty">${icon('lock')}<b style="color:var(--text)">Can't open this clip</b><span>${esc(errMsg(e))}</span></div>`;
    return paint();
  }
  const src = `/api/files/${c.id}/raw`;
  const dl = `${src}?download=1`;
  document.title = c.name;
  main.innerHTML = `
    <div class="file-box clip-page">
      <div class="viewer">${viewerHTML(c.kind, src, c.name, dl)}</div>
      <div class="clip-body">
        <div class="row" style="align-items:flex-start">
          <div class="grow"><h1 class="clip-title">${esc(c.name)}</h1>
            <a class="row owner" href="/u/${esc(c.owner.username)}" data-go="/u/${esc(c.owner.username)}">${avatar(c.owner, 28)}<b>${esc(c.owner.displayName)}</b>
              <span class="muted">· ${fmtDate(c.createdAt)} · ${fmtSize(c.size)}</span></a></div>
          <div class="row">
            ${c.canEdit ? `<button class="btn" id="editClip">${icon('pencil')}<span class="lbl">Edit</span></button>` : ''}
            ${c.canEdit && state.allowSharing ? `<button class="btn" id="shareClip">${icon('link')}<span class="lbl">Share link</span></button>` : ''}
            <a class="btn primary" href="${dl}" download>${icon('download')}<span class="lbl">Download</span></a>
          </div>
        </div>
        ${c.description ? `<p class="caption">${richText(c.description)}</p>` : ''}
        <div class="row wrap">
          <span class="badge">${c.visibility === 'friends' ? `${icon('users')}Friends` : `${icon('lock')}Private`}</span>
          ${c.tags.map(t => `<a class="chip" href="/u/${esc(t.username)}" data-go="/u/${esc(t.username)}">${avatar(t, 20)}${esc(t.displayName)}</a>`).join('')}
        </div>
      </div>
    </div>`;
  paint();
  wireViewer($('.viewer', main)!, c.kind, src, dl);
  const ed = $('#editClip');
  if (ed) ed.onclick = () => detailsModal(c.id);
  const sh = $('#shareClip');
  if (sh) sh.onclick = () => openShare(c.id, c.name);
}

/* =========================================================================================
   Notifications
   ========================================================================================= */
function setUnread(n: number) {
  state.unread = n;
  const dot = $('#bellBtn .dot');
  if (dot) { dot.textContent = n > 99 ? '99+' : String(n); dot.classList.toggle('hidden', !n); }
}

async function notificationsMenu(anchor: HTMLElement) {
  let list: Notice[];
  try { list = await api<Notice[]>('GET', '/notifications'); } catch (e) { return fail(e); }
  const text = (n: Notice) => {
    const who = `<b>${esc(n.actor?.displayName ?? 'Someone')}</b>`;
    const file = `<b>${esc(n.file?.name ?? 'a clip')}</b>`;
    return ({
      friend_request: `${who} sent you a friend request`,
      friend_accept: `${who} accepted your friend request`,
      tag: `${who} tagged you in ${file}`,
      friend_clip: `${who} shared ${file} with friends`,
    } as Record<string, string>)[n.type] ?? `${who} did something`;
  };
  const target = (n: Notice) => n.type === 'friend_request' ? '/friends'
    : n.file ? `/f/${n.file.id}` : n.actor ? `/u/${n.actor.username}` : '/';
  menu(anchor, `<div class="notes">
      <div class="notes-head"><b>Notifications</b></div>
      ${list.length ? list.map(n => `<button data-a="${esc(target(n))}" class="note ${n.read ? '' : 'unread'}">
        ${n.actor ? avatar(n.actor, 32) : icon('bell')}<span class="grow">${text(n)}<small class="muted">${timeAgo(n.createdAt)}</small></span></button>`).join('')
        : '<div class="muted" style="padding:16px 12px">Nothing yet.</div>'}
    </div>`, path => go(path));
  const m = $('.menu');
  if (m) { m.style.minWidth = '340px'; m.style.left = `${Math.max(8, Math.min(anchor.getBoundingClientRect().right - 340, innerWidth - 348))}px`; }
  if (state.unread) api('POST', '/notifications/read').then(() => setUnread(0)).catch(() => {});
}

// Keep the bell up to date.
setInterval(() => {
  if (!state?.user || document.hidden || !$('#bellBtn')) return;
  api<{ unread: number }>('GET', '/notifications/count').then(r => setUnread(r.unread)).catch(() => {});
}, 60_000);

/* =========================================================================================
   Global events
   ========================================================================================= */
document.addEventListener('click', e => {
  const t = e.target as HTMLElement;
  const at = <T extends HTMLElement = HTMLElement>(sel: string) => t.closest<T>(sel);
  let el: HTMLElement | null;

  if (!t.closest('.menu') && !at('[data-menu],[data-umenu],#avatarBtn,#bellBtn')) closeMenu();

  if (at('.theme-toggle')) {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('fs-theme', next);
    document.querySelectorAll('.theme-toggle').forEach(b => { b.innerHTML = icon(next === 'dark' ? 'sun' : 'moon'); });
    return paint();
  }
  if ((el = at('[data-switch]'))) return el.classList.toggle('on');
  if (at('[data-close]')) return closeModal();
  if (at('[data-logout]')) { e.preventDefault(); return logout(); }
  if ((el = at('[data-go]'))) {
    if (e.ctrlKey || e.metaKey) return; // let the browser open a new tab
    e.preventDefault(); return go(el.dataset.go!);
  }
  if ((el = at('#bellBtn'))) return notificationsMenu(el);
  if ((el = at('[data-friend]'))) return friendAction(el.dataset.friend!, el.dataset.act!);
  if (at('[data-pick]')) return picker.click();
  if ((el = at('#avatarBtn'))) return profileMenu(el);
  if ((el = at('[data-section]'))) { adminSection = el.dataset.section as typeof adminSection; return renderAdminSection(); }
  if ((el = at('[data-filter]'))) { filter = el.dataset.filter!; document.querySelectorAll<HTMLElement>('[data-filter]').forEach(b => b.classList.toggle('active', b === el)); return renderFiles(); }
  if ((el = at('[data-view]'))) { view = el.dataset.view!; localStorage.setItem('fs-view', view); document.querySelectorAll<HTMLElement>('[data-view]').forEach(b => b.classList.toggle('active', b === el)); return renderFiles(); }
  if ((el = at('[data-umenu]'))) { const u = users.find(x => x.id === Number(el!.dataset.umenu)); return u && userMenu(el, u); }
  if ((el = at('[data-copy-invite]'))) return copy(inviteUrl(el.dataset.copyInvite!), 'Invite copied');
  if ((el = at('[data-del-invite]'))) {
    const token = el.dataset.delInvite!;
    return api('DELETE', `/admin/invites/${token}`).then(() => { toast('Invite removed', 'trash-2'); invitesSection(); }).catch(fail);
  }

  // File actions (grid, list, preview header). These need the file list.
  if ((el = at('[data-menu]'))) { const f = findFile(el.dataset.menu!); return f && fileMenu(el, f); }
  if ((el = at('[data-share]')) && !at('[data-copy-link],[data-revoke]')) {
    const f = findFile(el.dataset.share!);
    return openShare(el.dataset.share!, f?.name ?? el.dataset.name ?? 'file');
  }
  if ((el = at('[data-dl]'))) { const f = findFile(el.dataset.dl!); return f && download(`${rawUrl(f)}?download=1`); }
  if ((el = at('[data-open]'))) { const f = findFile(el.dataset.open!); return f && openPreview(f); }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeMenu(); closeModal(); }
});

route();
