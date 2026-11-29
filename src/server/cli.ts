// Small admin CLI for when you're locked out.
//   file-share reset-password <username>
//   file-share list-users
import { get, run, all, type UserRow } from './db.js';
import { hashPassword, tempPassword } from './util.js';

const [cmd, arg] = process.argv.slice(2);

if (cmd === 'reset-password' && arg) {
  const u = get<UserRow>(`SELECT * FROM users WHERE username = ?`, arg);
  if (!u) { console.error(`No user named "${arg}"`); process.exit(1); }
  const pw = tempPassword();
  run(`UPDATE users SET password_hash = ?, must_change_pw = 1, disabled = 0 WHERE id = ?`, await hashPassword(pw), u.id);
  run(`DELETE FROM sessions WHERE user_id = ?`, u.id);
  console.log(`Temporary password for ${u.username}: ${pw}`);
  console.log('They will be asked to change it on next sign-in.');
} else if (cmd === 'list-users') {
  for (const u of all<UserRow>(`SELECT * FROM users ORDER BY id`)) {
    console.log(`${u.username.padEnd(24)} ${u.role.padEnd(6)} ${u.disabled ? 'disabled' : ''}`);
  }
} else {
  console.log('Usage:\n  file-share reset-password <username>\n  file-share list-users');
  process.exit(cmd ? 1 : 0);
}
