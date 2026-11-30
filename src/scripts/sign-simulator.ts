import 'dotenv/config';
import { createLogger } from '../config/create-logger.js';
import { systemClock } from '../lib/clock.js';
import { SignClient } from '../sign-simulator/client.js';
import { newDemoCa } from '../sign-simulator/provider.js';
import { parseSignSimulatorConfig, simulateSigning, wantsNewCa } from '../sign-simulator/simulator.js';

const logger = createLogger({ NODE_ENV: 'production', LOG_LEVEL: 'info' });
const args = process.argv.slice(2);

try {
  if (wantsNewCa(args)) {
    const { publicKey, privateKey } = newDemoCa();
    process.stdout.write(`SIGNATURE_CA_PUBLIC_KEYS=${publicKey}\nSIGN_CA_PRIVATE_KEY=${privateKey}\n`);
  } else {
    const config = parseSignSimulatorConfig(args, process.env);
    const tally = await simulateSigning(config, { client: new SignClient(config), clock: systemClock, logger });
    if (tally.failed > 0) process.exitCode = 1;
  }
} catch (err) {
  logger.fatal({ err }, 'Signature simulation failed');
  process.exitCode = 1;
}
