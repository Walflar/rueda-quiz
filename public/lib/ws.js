export class RoomSocket {
  constructor(options) {
    this.options = options;
    this.ws = null;
    this.closed = false;
    this.retry = 0;
    this.timer = 0;
    this.token = options.token || '';
  }

  url() {
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    const params = new URLSearchParams({ role: this.options.role });
    if (this.token) params.set('token', this.token);
    return `${protocol}://${location.host}/api/games/${encodeURIComponent(
      this.options.code,
    )}/ws?${params.toString()}`;
  }

  connect() {
    if (this.closed) return;
    this.options.onStatus?.('connecting');

    let ws;
    try {
      ws = new WebSocket(this.url());
    } catch {
      this.options.onStatus?.('offline');
      this.schedule();
      return;
    }

    this.ws = ws;

    ws.addEventListener('open', () => {
      this.retry = 0;
      this.options.onStatus?.('online');
      if (this.options.role === 'host') {
        ws.send(JSON.stringify({ type: 'hello' }));
      } else {
        ws.send(
          JSON.stringify({
            type: 'join',
            token: this.token,
            name: this.options.join?.name,
            avatar: this.options.join?.avatar,
          }),
        );
      }
    });

    ws.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }

      if (message.type === 'welcome') {
        if (message.token) this.token = message.token;
        this.options.onWelcome?.(message);
        return;
      }
      if (message.type === 'state') {
        this.options.onState?.(message.state);
        return;
      }
      if (message.type === 'error') {
        this.options.onError?.(message);
      }
    });

    ws.addEventListener('close', () => {
      if (this.ws === ws) this.ws = null;
      this.options.onStatus?.('offline');
      if (!this.closed) this.schedule();
    });

    ws.addEventListener('error', () => {
      // El evento close se encarga de reconectar.
    });
  }

  schedule() {
    const delay = Math.min(8000, 600 * 1.7 ** this.retry);
    this.retry = Math.min(this.retry + 1, 8);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.connect(), delay);
  }

  send(message) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  close() {
    this.closed = true;
    window.clearTimeout(this.timer);
    try {
      this.ws?.close();
    } catch {
      // Socket ya cerrado.
    }
  }
}
