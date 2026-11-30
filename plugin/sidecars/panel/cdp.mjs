export class Renderer {
  constructor(url, onEvent) {
    this.url = url;
    this.onEvent = onEvent;
    this.pending = new Map();
    this.sequence = 0;
    this.closed = false;
  }

  async connect() {
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener('close', () => this.close());
    this.socket.addEventListener('message', event => {
      if (typeof event.data !== 'string' || event.data.length > 2_097_152) return;
      let response;
      try { response = JSON.parse(event.data); } catch { return; }
      const request = this.pending.get(response.id);
      if (request) {
        this.pending.delete(response.id);
        clearTimeout(request.timeout);
        if (response.error) request.reject(Error(`Renderer command failed (${response.error.code})`));
        else request.resolve(response.result);
      } else if (response.method) this.onEvent(response);
    });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Renderer connection timed out')), 4000);
      this.socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.socket.addEventListener('close', () => { clearTimeout(timeout); reject(Error('Renderer disconnected')); }, { once: true });
    });
  }

  send(method, params = {}) {
    if (this.closed || this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(Error('Renderer disconnected'));
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(Error(`Renderer command timed out: ${method}`));
      }, 6000);
      this.pending.set(id, { resolve, reject, timeout });
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.socket?.close();
    for (const request of this.pending.values()) {
      clearTimeout(request.timeout);
      request.reject(Error('Renderer disconnected'));
    }
    this.pending.clear();
  }
}
