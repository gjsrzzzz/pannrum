import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.mjs';

createServer().connect(new StdioServerTransport()).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
