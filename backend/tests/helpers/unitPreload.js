import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import dgram from "node:dgram";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import dotenv from "dotenv";

const blockNetwork = () => {
  throw new Error("Network access is disabled in backend unit tests. Mock the dependency.");
};
const blockEnvFile = () => {
  throw new Error("Loading .env files is disabled in backend unit tests.");
};

net.Socket.prototype.connect = blockNetwork;
net.connect = net.createConnection = blockNetwork;
tls.connect = blockNetwork;
http.request = http.get = https.request = https.get = blockNetwork;
http2.connect = blockNetwork;
dgram.createSocket = blockNetwork;
dns.lookup = dns.resolve = dns.promises.lookup = dns.promises.resolve = blockNetwork;
globalThis.fetch = blockNetwork;
dotenv.config = dotenv.configDotenv = dotenv.configVault = blockEnvFile;
process.loadEnvFile = blockEnvFile;
syncBuiltinESMExports();
