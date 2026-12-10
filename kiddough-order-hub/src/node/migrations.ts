// The migrations, embedded in the server bundle (Vite and the esbuild build both load "?raw" as text).
// Add every new file in migrations/ here; tests/node-server.test.ts fails if this list and the folder differ.
import m0001 from '../../migrations/0001_init.sql?raw';
import m0002 from '../../migrations/0002_channels.sql?raw';
import m0003 from '../../migrations/0003_issues.sql?raw';
import m0004 from '../../migrations/0004_listings.sql?raw';
import m0005 from '../../migrations/0005_inventory.sql?raw';

export const MIGRATIONS: { name: string; sql: string }[] = [
  { name: '0001_init.sql', sql: m0001 },
  { name: '0002_channels.sql', sql: m0002 },
  { name: '0003_issues.sql', sql: m0003 },
  { name: '0004_listings.sql', sql: m0004 },
  { name: '0005_inventory.sql', sql: m0005 },
];
