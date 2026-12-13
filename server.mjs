// Local server for Pulse, a live view of a Jira sprint and project. Reads from Jira; it writes only when you press a button:
// a new issue, reassigning one, or moving its status or sprint. Run: node --watch server.mjs
import { createServer } from 'node:http';
import { PORT } from './server/config.mjs';
import { handle } from './server/routes.mjs';

createServer(handle).listen(PORT, '127.0.0.1', () => console.log(`Pulse: http://localhost:${PORT}`));
