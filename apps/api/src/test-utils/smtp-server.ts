import { createServer, type AddressInfo, type Socket } from 'net';

export interface ReceivedMail { auth: string; from: string; to: string[]; data: string }

/** A mail server on localhost, so tests see what really goes over the wire. It refuses recipients that start with "refused". */
export async function startSmtpServer() {
  const mails: ReceivedMail[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket)).on('error', () => undefined);
    let mail: ReceivedMail = { auth: '', from: '', to: [], data: '' };
    let buffer = '';
    let inData = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    const address = (line: string) => /<(.*)>/.exec(line)?.[1] ?? '';
    const command = (line: string) => {
      const verb = line.toUpperCase();
      if (verb.startsWith('EHLO')) say('250-localhost\r\n250 AUTH PLAIN');
      else if (verb.startsWith('AUTH PLAIN')) {
        mail.auth = Buffer.from(line.slice(11), 'base64').toString();
        say(mail.auth.endsWith('\0wrong') ? '535 Authentication failed' : '235 OK');
      } else if (verb.startsWith('MAIL FROM')) { mail.from = address(line); say('250 OK'); }
      else if (verb.startsWith('RCPT TO')) {
        if (address(line).startsWith('refused')) say('550 No such user');
        else { mail.to.push(address(line)); say('250 OK'); }
      } else if (verb === 'DATA') { inData = true; say('354 Go'); }
      else if (verb === 'QUIT') { say('221 Bye'); socket.end(); }
      else say('250 OK');
    };
    say('220 localhost');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      for (;;) {
        const end = buffer.indexOf(inData ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const part = buffer.slice(0, end);
        buffer = buffer.slice(end + (inData ? 5 : 2));
        if (inData) {
          mails.push({ ...mail, data: part.replace(/^\.\./gm, '.') });
          mail = { ...mail, from: '', to: [], data: '' };
          inData = false;
          say('250 Queued');
        } else command(part);
      }
    });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  return {
    mails,
    port: (server.address() as AddressInfo).port,
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise((done) => { server.close(done); });
    },
  };
}
