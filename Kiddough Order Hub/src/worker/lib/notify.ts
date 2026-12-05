// Notification adapter (SPEC 21). Email/WhatsApp providers are connected later; until then every
// notification is written to the audit log (action "notify.*") and the Worker log, so nothing is lost.
import type { Env } from '../env';
import { audit } from './util';
import { getSetting } from '../routes/settings';

export interface Notifier {
  send(to: string[], subject: string, body: string): Promise<void>;
}

export const logNotifier: Notifier = {
  async send(to, subject, body) {
    console.log(JSON.stringify({ notify: 'email', to, subject, body: body.slice(0, 2000) }));
  },
};

export async function notifyAdmins(env: Env, subject: string, body: string) {
  const to = await getSetting<string[]>(env.DB, 'notify.admin_emails');
  await logNotifier.send(to, subject, body);
  await audit(env.DB, null, 'notify.email', 'notification', null, { to: to.length, subject });
}
