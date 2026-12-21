import { createAuthSocket } from './auth-socket';

// The live chat widget's connection (namespace /chat).
const chatSocket = createAuthSocket('/chat');

export const subscribeToChatSocket = chatSocket.subscribe;
export const getChatSocketSnapshot = chatSocket.getSnapshot;
