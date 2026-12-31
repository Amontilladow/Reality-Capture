import { startStack } from './stack.mjs';

export default async function setup() {
  const stack = await startStack();
  globalThis.__M4OS_STACK__ = stack;
  // Jest passes process.env on to the test workers.
  process.env.STACK_API_URL = stack.base;
  process.env.STACK_JWT_SECRET = stack.jwtSecret;
}
