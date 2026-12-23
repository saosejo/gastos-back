// service/googleAuth.js
// Signs a user in with a Google authorization code.
const User = require('../models/user');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';

/** An error whose message is safe to show to the client. */
class GoogleAuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

const defaultFetch = (...args) => fetch(...args);

async function fetchGoogleProfile(code, redirectUri, httpFetch) {
  const tokenRes = await httpFetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    throw new GoogleAuthError('Failed to get access token from Google');
  }

  const userRes = await httpFetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  return userRes.json();
}

/**
 * Exchanges the code for the Google profile, then returns the matching user,
 * creating one on first sign-in. Only a verified Google email is trusted,
 * because the email is what links a Google account to an existing account.
 */
async function signInWithGoogle(code, redirectUri, { httpFetch = defaultFetch } = {}) {
  const profile = await fetchGoogleProfile(code, redirectUri, httpFetch);

  if (typeof profile.email !== 'string' || !profile.email || !profile.verified_email) {
    throw new GoogleAuthError('Your Google account does not have a verified email');
  }

  const existingUser = await User.findOne({ email: profile.email });
  if (existingUser) {
    return existingUser;
  }

  const newUser = new User({ email: profile.email });
  await newUser.save();
  return newUser;
}

module.exports = { signInWithGoogle, GoogleAuthError };
