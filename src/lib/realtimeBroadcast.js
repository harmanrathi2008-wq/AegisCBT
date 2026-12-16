export async function sendRealtimeBroadcast(channel, event, payload) {
  if (!channel) return null;

  if (channel.state === 'joined') {
    return channel.send({ type: 'broadcast', event, payload });
  }

  return channel.httpSend(event, payload);
}
