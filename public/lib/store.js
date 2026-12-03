const PREFIX = 'rq:';

function read(key) {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    // El almacenamiento puede estar bloqueado en modo privado.
  }
}

function remove(key) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // Nada que hacer.
  }
}

export function getHostToken(code) {
  return read(`host:${code}`);
}

export function setHostToken(code, token) {
  write(`host:${code}`, token);
}

export function getPlayer(code) {
  const raw = read(`player:${code}`);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    return data && typeof data.token === 'string' ? data : null;
  } catch {
    return null;
  }
}

export function setPlayer(code, data) {
  write(`player:${code}`, JSON.stringify(data));
}

export function clearPlayer(code) {
  remove(`player:${code}`);
}

export function getMuted() {
  return read('muted') === '1';
}

export function setMuted(muted) {
  write('muted', muted ? '1' : '0');
}
