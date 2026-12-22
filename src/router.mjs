import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {handle,request} from './wecom.mjs';
import {dispatch} from './orca.mjs';

const valid = id => typeof id === 'string' && /^[a-zA-Z0-9_][\w.@:+-]{0,255}$/.test(id);
export function validate(routes) {
  const seen = new Set(), sessions = new Set();
  if (!Array.isArray(routes) || !routes.length) throw new Error('Missing routes');
  for (const r of routes) {
    const key = r.type + ':' + r.id;
    if (!['single','group'].includes(r.type) || !valid(r.id) || seen.has(key) ||
        !Array.isArray(r.users) || !r.users.length || !r.users.every(valid) ||
        (r.type === 'single' && (r.users.length !== 1 || r.users[0] !== r.id)) ||
        ('session' in r && (!valid(r.session) || sessions.has(r.session))) ||
        ('allowRun' in r && typeof r.allowRun !== 'boolean') ||
        ('jobs' in r && (!r.jobs || typeof r.jobs !== 'object' || Array.isArray(r.jobs))) ||
        Object.entries(r.jobs ?? {}).some(([name,id]) => !/^[\w-]+$/.test(name) || !valid(id)))
      throw new Error('Invalid or duplicate route');
    seen.add(key);
    if (r.session) sessions.add(r.session);
  }
}

function sqliteClaim(file) {
  const {DatabaseSync} = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS seen (key TEXT PRIMARY KEY, ts INTEGER)');
  const claim = db.prepare('INSERT OR IGNORE INTO seen VALUES (?, ?)');
  const clean = db.prepare('DELETE FROM seen WHERE ts < ?');
  return (key,now) => {
    clean.run(now - 86400000);
    return claim.run(key,now).changes;
  };
}

export function router({client,botId,routes,call,file=':memory:',reserve,activity=()=>{}}) {
  validate(routes);
  const claimMessage = reserve ?? sqliteClaim(file);
  const busy = new Set();
  return async frame => {
    const b = frame?.body;
    const msg = request(b,botId);
    if (!msg || Buffer.byteLength(msg.text) > 16384) return;
    const channel = b.chattype === 'group' ? b.chatid : b.from.userid;
    const route = routes.find(r => r.type === b.chattype && r.id === channel &&
      r.users.includes(b.from.userid));
    if (!route) return;
    const key = createHash('sha256').update(JSON.stringify([botId,msg.scope,msg.id])).digest('hex');
    const now = Date.now();
    if (!await claimMessage(key, now)) return;
    activity(b.chattype);
    return handle(client,frame,botId,async () => {
      if (busy.has(route)) return '当前会话正忙，请稍后再试。';
      busy.add(route);
      try { return await dispatch(call,route,msg.text); }
      finally { busy.delete(route); }
    });
  };
}
