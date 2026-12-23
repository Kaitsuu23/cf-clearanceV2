const formatTimestamp = () => {
  const now = new Date();
  const date = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }); // YYYY-MM-DD
  const time = now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false }); // HH:MM:SS
  return `${date} ${time} WIB`;
};

const serializeMeta = (meta) => {
  if (!meta || Object.keys(meta).length === 0) return '';
  try {
    return ` ${JSON.stringify(meta)}`;
  } catch {
    return '';
  }
};

export const logger = {
  info(message, meta) {
    console.log(`[${formatTimestamp()}] [INFO] ${message}${serializeMeta(meta)}`);
  },
  warn(message, meta) {
    console.warn(`[${formatTimestamp()}] [WARN] ${message}${serializeMeta(meta)}`);
  },
  error(message, meta) {
    console.error(`[${formatTimestamp()}] [ERROR] ${message}${serializeMeta(meta)}`);
  },
};
