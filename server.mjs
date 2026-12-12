// Local server for Pulse, a live view of a Jira sprint and project. Reads from Jira; the only writes are reassigning an issue
// or moving its status, when you press the button. Run: node --watch server.mjs
import { createServer } from 'node:http';
import { PORT } from './server/config.mjs';
import { handle } from './server/routes.mjs';

createServer(handle).listen(PORT, '127.0.0.1', () => console.log(`Pulse: http://localhost:${PORT}`));
