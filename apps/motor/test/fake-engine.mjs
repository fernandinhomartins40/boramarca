// Stand-in for the Rust engine: same JSON lines, no network. The test drives it through a control
// file next to the session: each line appended there is printed as an engine event.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const db = process.argv.at(-1);
const dir = path.dirname(db);
const control = path.join(path.dirname(dir), `${path.basename(dir)}.control`);
const log = path.join(path.dirname(dir), `${path.basename(dir)}.log`);
const out = (v) => process.stdout.write(JSON.stringify(v) + '\n');
const note = (v) => fs.appendFileSync(log, JSON.stringify(v) + '\n');

const paired = fs.existsSync(path.join(dir, 'conectado'));
fs.writeFileSync(db, 'session');
note({ op: 'open', paired });
if (paired) out({ ev: 'pronto', me: '5511988887777', name: 'Ana', picture: null });
else out({ ev: 'qr', code: 'qr-1', ms: 60000 });

let read = fs.existsSync(control) ? fs.readFileSync(control, 'utf8').length : 0;
setInterval(() => {
  if (!fs.existsSync(control)) return;
  const all = fs.readFileSync(control, 'utf8');
  for (const line of all.slice(read).split('\n').filter(Boolean)) {
    const v = JSON.parse(line);
    if (v.crash) process.exit(3);
    out(v);
  }
  read = all.length;
}, 10);

let codes = 0;
readline
  .createInterface({ input: process.stdin })
  .on('line', (line) => {
    const r = JSON.parse(line);
    note(r);
    const ok = (v) => out({ id: r.pedido, ok: v });
    if (r.op === 'pair') {
      if (r.phone === '5511900000400')
        return out({ id: r.pedido, err: 'bad-request 5511900000400' });
      return ok({ code: `ABCD123${++codes}` });
    }
    if (r.op === 'check')
      return r.phone === '5511900000404'
        ? ok({ exists: false })
        : ok({ exists: true, phone: r.phone.replace(/^(55\d\d)9/, '$1') });
    if (r.op === 'send')
      return r.text === 'recusar'
        ? out({ id: r.pedido, err: 'nack:463' })
        : ok({ id: 'MSG1', confirmed: true });
    if (r.op === 'logout') out({ ev: 'saiu' });
    ok({});
  })
  .on('close', () => process.exit(0));
