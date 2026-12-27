/** HTTP methods that change data: the ones the view-only guards restrict and the audit interceptor records. */
export const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
