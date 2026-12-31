import { startStack } from '../../api/test/stack/stack.mjs';
import { API_PORT, WEB_ORIGIN } from './playwright.config';
import { frontApi, serveWeb } from './web-server.mjs';

/** The same real system as the full system tests (API, IFC worker, PostgreSQL, Redis, storage), plus the built web app. */
export default async function setup() {
  const web = await serveWeb(Number(new URL(WEB_ORIGIN).port));
  const stack = await startStack({ webOrigin: WEB_ORIGIN }).catch((error) => { web.close(); throw error; });
  const api = await frontApi(API_PORT, new URL(stack.base));
  return async () => {
    for (const server of [web, api]) { server.closeAllConnections(); server.close(); }
    await stack.stop();
  };
}
