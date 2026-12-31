export default async function teardown() {
  await globalThis.__M4OS_STACK__?.stop();
}
