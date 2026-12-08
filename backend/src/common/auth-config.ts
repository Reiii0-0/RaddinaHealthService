const DEVELOPMENT_SECRETS = {
  access: 'raddina_jwt_access_secret_key_2026_pbkk_its',
  refresh: 'raddina_jwt_refresh_secret_key_2026_pbkk_its',
};

export function jwtSecret(kind: 'access' | 'refresh'): string {
  const name = kind === 'access' ? 'JWT_ACCESS_SECRET' : 'JWT_REFRESH_SECRET';
  const configured = process.env[name];
  if (process.env.NODE_ENV === 'production' && (!configured || configured.trim().length < 32 || Object.values(DEVELOPMENT_SECRETS).includes(configured))) {
    throw new Error(`${name} wajib memakai rahasia khusus produksi minimal 32 karakter. Atur variabel lingkungan sebelum menjalankan server.`);
  }
  if (process.env.NODE_ENV === 'production' && process.env.JWT_ACCESS_SECRET === process.env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET dan JWT_REFRESH_SECRET wajib berbeda untuk memisahkan token akses dan pembaruan sesi.');
  }
  return configured || DEVELOPMENT_SECRETS[kind];
}
