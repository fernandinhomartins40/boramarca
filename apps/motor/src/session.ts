import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Outbox, type WebhookTarget } from './outbox.ts';

export type Status = 'disconnected' | 'waiting_qr' | 'connecting' | 'connected' | 'error';

export class MotorError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface SessionOptions {
  /** Engine command: executable plus fixed arguments; the session file goes last. */
  command: string[];
  webhook: WebhookTarget;
  /** Base of the reopening backoff (tests use a short one). */
  retryMs?: number;
}

interface EngineMessage {
  ev?: string;
  id?: number | string;
  ok?: unknown;
  err?: string;
  code?: string;
  ms?: number;
  me?: string | null;
  name?: string | null;
  picture?: string | null;
  msg?: string;
  phone?: string | null;
  type?: string;
  body?: string;
  ts?: number;
  mime?: string | null;
  seconds?: number | null;
  file?: string | null;
}

interface Code {
  value: string;
  expiresAt: number;
}

/** The phone code is good for 3 minutes on WhatsApp's side; we announce a little less. */
const PAIR_TTL_MS = 170_000;
/** A QR screen nobody looks at is closed after this long. */
const PAIRING_IDLE_MS = 5 * 60_000;
/** A paired number offline for this long gets a fresh process (and a fresh WhatsApp version). */
const STUCK_MS = 10 * 60_000;
const MAX_RETRY_MS = 5 * 60_000;
const FAILURES_TO_WARN = 5;

const maskNumbers = (t: string) => t.replace(/\d{6,}/g, '<num>');

/** One WhatsApp number: an engine process plus its folder. Copied from Fuse Control (src/whatsapp.js). */
export class Session {
  readonly instance: string;
  private readonly dir: string;
  private readonly opts: SessionOptions;
  private readonly outbox: Outbox;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private state: Status = 'disconnected';
  private stateSince = Date.now();
  private phone: string | null = null;
  private name: string | null = null;
  private picture: string | null = null;
  private qr: Code | null = null;
  private qrOver = false;
  private pair: (Code & { phone: string }) | null = null;
  private pairRequest: { phone: string; code: Promise<Code> } | null = null;
  private askedAt = 0;
  private failures = 0;
  private warned = false;
  private retryTimer: NodeJS.Timeout | null = null;
  private pairTimer: NodeJS.Timeout | null = null;
  private starting: Promise<void> | null = null;
  private stopping: Promise<void> | null = null;
  /** Our own logout: the engine also reports it as "unlinked", which must not warn anybody. */
  private leaving = false;
  private seq = 0;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private readonly waiters = new Set<() => void>();
  /** Number as the professional typed it -> number WhatsApp uses (old mobiles without the 9). */
  private readonly addresses = new Map<string, string>();
  /** Engine lines are handled one at a time, so webhooks keep the order of the messages. */
  private chain: Promise<void> = Promise.resolve();

  constructor(instance: string, dir: string, opts: SessionOptions) {
    this.instance = instance;
    this.dir = dir;
    this.opts = opts;
    this.outbox = new Outbox(path.join(dir, 'fila'), instance, opts.webhook);
  }

  private readonly report = (err: Error) =>
    console.error(`[${this.instance}] ${maskNumbers(err.message)}`);

  private get pairedFile() {
    return path.join(this.dir, 'conectado');
  }
  /** Already linked once: reconnects by itself, without a QR code. */
  get paired() {
    return existsSync(this.pairedFile);
  }

  async create() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
  }

  /** Called when the service starts. */
  async resume() {
    this.outbox.flush();
    if (this.paired) await this.start();
  }

  status() {
    const on = this.state === 'connected';
    return {
      status: this.state,
      phone: on ? this.phone : null,
      profileName: on ? this.name : null,
      profilePictureUrl: on ? this.picture : null,
    };
  }

  // ---- pairing

  async getQr() {
    this.askedAt = Date.now();
    // The QR round ended while a phone code was pending: the professional changed their mind.
    if (this.proc && this.qrOver && !this.paired) await this.stop();
    await this.start();
    const fresh = () => (this.qr && this.qr.expiresAt > Date.now() ? this.qr : null);
    const qr = await this.waitFor(fresh);
    return { qr: qr.value, expiresAt: new Date(qr.expiresAt).toISOString() };
  }

  async getPairingCode(phone: string) {
    this.askedAt = Date.now();
    const live = this.pair;
    // A second code would break the first one, which may be half typed on the phone.
    if (this.proc && live?.phone === phone && live.expiresAt > Date.now())
      return this.codeJson(live);
    // Concurrent requests (double tap, retry) share the same code; another phone waits its turn.
    if (this.pairRequest && this.pairRequest.phone !== phone)
      await this.pairRequest.code.catch(() => {});
    const mine = (this.pairRequest ??= { phone, code: this.requestCode(phone) });
    try {
      return this.codeJson(await mine.code);
    } finally {
      if (this.pairRequest === mine) this.pairRequest = null;
    }
  }

  private codeJson(c: Code) {
    return { code: c.value, expiresAt: new Date(c.expiresAt).toISOString() };
  }

  private async requestCode(phone: string): Promise<Code> {
    if (this.proc && this.qrOver && !this.paired) await this.stop();
    await this.start();
    await this.waitFor(() => this.qr); // the first QR proves the connection is ready to pair
    const at = Date.now();
    let code: string;
    try {
      ({ code } = (await this.request('pair', { phone }, 20_000)) as { code: string });
    } catch (err) {
      // WhatsApp throttles codes per number with a generic refusal.
      console.error(`[${this.instance}] código recusado: ${maskNumbers((err as Error).message)}`);
      throw new MotorError(409, 'pairing_unavailable', 'O WhatsApp não liberou o código agora');
    }
    this.pair = { phone, value: code, expiresAt: at + PAIR_TTL_MS };
    return this.pair;
  }

  /** The QR round ended: keep it going while somebody is asking, otherwise close. */
  private pairingOver() {
    if (this.paired || !this.proc) return;
    const left = (this.pair?.expiresAt ?? 0) - Date.now();
    if (left > 0) {
      if (this.pairTimer) clearTimeout(this.pairTimer);
      this.pairTimer = setTimeout(() => this.pairingOver(), left + 1000);
      this.pairTimer.unref();
      return;
    }
    const watched = Date.now() - this.askedAt < PAIRING_IDLE_MS;
    this.stop()
      .then(async () => {
        if (watched) return this.start();
        this.setState('disconnected');
        await this.emit('qrcode.updated', { qrcode: { code: null, pairingCode: null } });
      })
      .catch(this.report);
  }

  // ---- messages

  async sendText(to: string, text: string) {
    const r = (await this.ask('send', { to: await this.address(to), text }, 45_000)) as {
      id: string;
      confirmed: boolean;
    };
    if (!r.confirmed) console.error(`[${this.instance}] envio sem confirmação do WhatsApp`);
    return { id: r.id };
  }

  async typing(to: string, ms: number) {
    await this.ask('typing', { to: await this.address(to), ms }, ms + 10_000);
  }

  private async address(phone: string) {
    const known = this.addresses.get(phone);
    if (known) return known;
    const r = (await this.ask('check', { phone }, 20_000)) as { exists: boolean; phone?: string };
    if (!r.exists) throw new MotorError(422, 'no_whatsapp', 'Este número não tem WhatsApp');
    const address = r.phone ?? phone;
    this.addresses.set(phone, address);
    return address;
  }

  private async ask(op: string, args: object, timeoutMs: number) {
    if (this.state !== 'connected')
      throw new MotorError(409, 'not_connected', 'O WhatsApp não está conectado');
    try {
      return await this.request(op, args, timeoutMs);
    } catch (err) {
      if (err instanceof MotorError) throw err;
      const message = maskNumbers((err as Error).message);
      console.error(`[${this.instance}] ${op} falhou: ${message}`);
      throw new MotorError(502, 'whatsapp_refused', message);
    }
  }

  // ---- lifecycle

  /** Unlinks the number on the phone too; the folder stays, ready to pair again. */
  async logout() {
    this.leaving = true;
    try {
      if (this.state === 'connected') await this.request('logout', {}, 10_000).catch(() => {});
      await this.stop();
      await this.wipe();
      this.setState('disconnected');
    } finally {
      this.leaving = false;
    }
  }

  async remove() {
    await this.logout();
    await this.outbox.close();
    await fs.rm(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  async shutdown() {
    await this.stop();
    await this.outbox.close();
  }

  /** Called every minute by the service. */
  watch() {
    if (this.proc && this.paired && this.state === 'connecting' && this.age() > STUCK_MS) {
      console.error(`[${this.instance}] sem conexão há muito tempo; reabrindo o motor`);
      this.stateSince = Date.now();
      this.stop()
        .then(() => this.start())
        .catch(this.report);
    }
  }
  private age() {
    return Date.now() - this.stateSince;
  }

  private setState(state: Status) {
    if (state !== this.state) this.stateSince = Date.now();
    this.state = state;
    this.notify();
  }
  private notify() {
    for (const w of [...this.waiters]) w();
  }

  /** One opening at a time: a second one would delete the files the first is using. */
  private start() {
    return (this.starting ??= this.open().finally(() => {
      this.starting = null;
    }));
  }

  private async open() {
    await this.stopping;
    if (this.proc) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    await this.create();
    // Leftovers of a pairing that did not finish confuse the next one.
    if (!this.paired) await this.wipe();
    const [exe, ...args] = this.opts.command;
    const proc = spawn(exe!, [...args, path.join(this.dir, 'motor.db')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      // The engine needs no secret of ours.
      env: {
        PATH: process.env.PATH,
        SYSTEMROOT: process.env.SYSTEMROOT,
        MOTOR_LOG: process.env.MOTOR_LOG,
      },
    });
    this.proc = proc;
    this.qrOver = false;
    this.setState('connecting');
    proc.stdin.on('error', () => {});
    proc.stderr.pipe(process.stderr, { end: false });
    proc.on('error', (err) => this.exited(proc, err.message));
    proc.on('close', (code) => this.exited(proc, `código ${code}`));
    let rest = '';
    proc.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) this.line(proc, line);
    });
  }

  private line(proc: ChildProcessWithoutNullStreams, line: string) {
    let m: EngineMessage;
    try {
      m = JSON.parse(line) as EngineMessage;
    } catch {
      return;
    }
    // Answers skip the queue: an event being handled may be waiting for one.
    if (!m.ev) {
      const p = this.pending.get(m.id as number);
      this.pending.delete(m.id as number);
      if (m.err !== undefined) p?.reject(new Error(m.err));
      else p?.resolve(m.ok);
      return;
    }
    this.chain = this.chain
      // A message already received is delivered even if the process closed meanwhile.
      .then(() => (this.proc === proc || m.ev === 'msg' ? this.event(m) : undefined))
      .catch(this.report);
  }

  private exited(proc: ChildProcessWithoutNullStreams, why: string) {
    if (this.proc !== proc) return;
    this.closeProc();
    if (!this.paired) {
      console.error(`[${this.instance}] o motor fechou antes de conectar (${maskNumbers(why)})`);
      this.setState('error');
      return;
    }
    this.failures++;
    const wait = Math.min(MAX_RETRY_MS, (this.opts.retryMs ?? 5000) * 2 ** (this.failures - 1));
    console.error(
      `[${this.instance}] o motor fechou (${maskNumbers(why)}); reabrindo em ${wait} ms`,
    );
    this.setState('connecting');
    if (this.failures >= FAILURES_TO_WARN && !this.warned) {
      this.warned = true;
      this.emitClosed('refused', null).catch(this.report);
    }
    this.retryTimer = setTimeout(() => this.start().catch(this.report), wait);
    this.retryTimer.unref();
  }

  private closeProc() {
    this.proc = null;
    this.qr = null;
    this.pair = null;
    for (const p of this.pending.values())
      p.reject(new MotorError(409, 'not_connected', 'A conexão com o WhatsApp fechou'));
    this.pending.clear();
  }

  private async stop() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pairTimer) clearTimeout(this.pairTimer);
    this.retryTimer = this.pairTimer = null;
    const proc = this.proc;
    if (!proc) return this.stopping ?? undefined;
    const done = new Promise<void>((resolve) => {
      proc.once('close', () => resolve());
      const timer = setTimeout(() => proc.kill('SIGKILL'), 10_000);
      proc.once('close', () => clearTimeout(timer));
    });
    this.closeProc();
    proc.stdin.end(); // the engine saves and closes
    this.stopping = done.finally(() => {
      this.stopping = null;
    });
    await this.stopping;
  }

  /** Deletes the WhatsApp session, keeping webhooks still waiting for the API. */
  private async wipe() {
    const names = await fs.readdir(this.dir).catch(() => [] as string[]);
    for (const n of names.filter((n) => n !== 'fila'))
      await fs.rm(path.join(this.dir, n), {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200,
      });
    this.phone = this.name = this.picture = null;
    this.addresses.clear();
  }

  private request(op: string, args: object, timeoutMs: number): Promise<unknown> {
    const proc = this.proc;
    if (!proc) throw new MotorError(409, 'not_connected', 'O WhatsApp não está conectado');
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('tempo esgotado esperando o WhatsApp'));
      }, timeoutMs);
      const end =
        <T>(fn: (v: T) => void) =>
        (v: T) => {
          clearTimeout(timer);
          fn(v);
        };
      this.pending.set(id, { resolve: end(resolve), reject: end(reject) });
      proc.stdin.write(JSON.stringify({ ...args, op, pedido: id }) + '\n');
    });
  }

  /** Resolves with the first truthy `pick()`; fails if the number connects or the engine closes. */
  private async waitFor<T>(pick: () => T | null, timeoutMs = 25_000): Promise<T> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      if (this.state === 'connected')
        throw new MotorError(409, 'already_connected', 'O número já está conectado');
      const v = pick();
      if (v) return v;
      const left = until - Date.now();
      if (left <= 0 || this.state === 'error')
        throw new MotorError(504, 'no_answer', 'O WhatsApp não respondeu');
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, left);
        this.waiters.add(done);
      });
    }
  }

  // ---- engine events -> state and webhooks

  private emit(event: string, data: unknown) {
    return this.outbox.push(event, this.instance, data);
  }
  private emitClosed(state: 'close' | 'refused', statusReason: number | null) {
    return this.emit('connection.update', { state, statusReason });
  }

  private async event(m: EngineMessage) {
    switch (m.ev) {
      case 'qr':
        if (this.paired) return; // already linked: never goes back to the QR by itself
        this.qr = { value: m.code!, expiresAt: Date.now() + (m.ms ?? 20_000) };
        return this.setState('waiting_qr');
      case 'qr_fim':
        this.qr = null;
        this.qrOver = true;
        return this.pairingOver();
      case 'lido':
        await fs.writeFile(this.pairedFile, '');
        this.qr = this.pair = null;
        return this.setState('connecting');
      case 'pronto': {
        const first = this.state !== 'connected';
        if (!this.paired) await fs.writeFile(this.pairedFile, '');
        this.phone = m.me ?? this.phone;
        this.name = m.name || this.name;
        this.picture = m.picture ?? this.picture;
        this.qr = this.pair = null;
        this.failures = 0;
        this.warned = false;
        this.setState('connected');
        if (!first) return; // second notice only brings the picture, served by status()
        return this.emit('connection.update', {
          state: 'open',
          statusReason: 200,
          wuid: this.phone && `${this.phone}@s.whatsapp.net`,
          profileName: this.name,
          profilePictureUrl: this.picture,
        });
      }
      case 'caiu': // the engine reconnects by itself
        if (this.state === 'connected') this.setState('connecting');
        return;
      case 'falha':
        return console.error(`[${this.instance}] conexão recusada: ${maskNumbers(m.msg ?? '')}`);
      case 'saiu': // unlinked on the phone
        if (this.leaving) return;
        await this.stop();
        await this.wipe();
        this.setState('disconnected');
        return this.emitClosed('close', 401);
      case 'ban':
        await this.stop();
        this.setState('error');
        return this.emitClosed('refused', 403);
      case 'erro':
        console.error(`[${this.instance}] erro do motor: ${m.code} ${maskNumbers(m.msg ?? '')}`);
        if (m.code === 'replaced') {
          // Opened somewhere else: insisting would make the two fight for the number.
          await this.stop();
          this.setState('error');
          return this.emitClosed('refused', 440);
        }
        // "outdated": a new process reads the current WhatsApp version. "start": it is closing already.
        if (m.code === 'outdated') this.proc?.stdin.end();
        return;
      case 'msg':
        return this.message(m);
    }
  }

  /** Baileys-shaped body, the format packages/whatsapp already parses. */
  private async message(m: EngineMessage) {
    let base64: string | undefined;
    if (m.file) {
      base64 = (await fs.readFile(m.file).catch(() => null))?.toString('base64');
      await fs.rm(m.file, { force: true });
    }
    const messageType =
      m.type === 'text' ? 'conversation' : m.type === 'audio' ? 'audioMessage' : 'otherMessage';
    await this.emit('messages.upsert', {
      key: {
        // No phone known for this sender: the API ignores it ("unknown_sender").
        remoteJid: m.phone ? `${m.phone}@s.whatsapp.net` : 'desconhecido@lid',
        fromMe: false,
        id: String(m.id),
      },
      pushName: m.name ?? null,
      messageType,
      message:
        m.type === 'text'
          ? { conversation: m.body }
          : m.type === 'audio'
            ? {
                audioMessage: { mimetype: m.mime ?? null, seconds: m.seconds ?? null },
                ...(base64 && { base64 }),
              }
            : {},
      messageTimestamp: m.ts ?? Math.floor(Date.now() / 1000),
    });
  }
}
