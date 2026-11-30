// loads the keys from the env file
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

dotenv.config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
  quiet: true,
});
console.log(`[startup] ${new Date().toISOString()} env loaded`);
