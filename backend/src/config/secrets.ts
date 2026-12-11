import crypto from 'crypto';

// This value was once the hard-coded fallback and is public in the repository, so it must never be trusted.
const KNOWN_PUBLIC_DEFAULT = 'nilepixel_super_secret_jwt_key_2026';

const fromEnv = process.env.JWT_SECRET;
const usable = !!fromEnv && fromEnv !== KNOWN_PUBLIC_DEFAULT;

if (!usable) {
  console.warn(
    '[security] JWT_SECRET is not set (or is the old public default). Using a random secret for this run: ' +
      'admin sessions end whenever the server restarts. Set a long random JWT_SECRET in the environment.'
  );
}

/** Secret that signs and verifies admin login tokens. Never falls back to a value in the source code. */
export const JWT_SECRET: string = usable ? fromEnv! : crypto.randomBytes(48).toString('hex');
