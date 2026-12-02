import { DatabaseSync, backup } from 'node:sqlite';

const [source, destination] = process.argv.slice(2);
const database = new DatabaseSync(source, { readOnly: true });
try {
  await backup(database, destination);
} finally {
  database.close();
}
