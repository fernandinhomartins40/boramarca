import path from 'node:path';
import { createService } from './server.ts';

const need = (name: string) => {
  const v = process.env[name];
  if (!v || v.length < 16) {
    console.error(`${name} é obrigatória (16 caracteres ou mais)`);
    process.exit(1);
  }
  return v;
};

const exe = process.platform === 'win32' ? '.exe' : '';
const motor =
  process.env.MOTOR_PATH ||
  path.join(import.meta.dirname, `../motor/target/release/boramarca-motor${exe}`);

const service = createService({
  command: [motor],
  dataDir: path.resolve(process.env.DATA_DIR || './data'),
  apiKey: need('MOTOR_API_KEY'),
  webhook: {
    baseUrl: process.env.WEBHOOK_BASE_URL || 'http://localhost:3333',
    secret: need('WHATSAPP_WEBHOOK_SECRET'),
  },
});

let closing = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    void service.close().then(() => process.exit(0));
  });

const port = Number(process.env.PORT) || 8086;
service.server.listen(port, process.env.HOST || '127.0.0.1', () =>
  console.log(`Motor do WhatsApp em ${port}`),
);
await service.resume();
