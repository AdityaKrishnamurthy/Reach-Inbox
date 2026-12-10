'use client';

// Login page card. Google is the only sign-in method, so the card offers
// just that button, says what happens after sign-in, and explains any
// error passed back from a failed OAuth redirect.

import React from 'react';
import { GoogleLoginButton } from './GoogleLoginButton';

interface LoginCardProps {
  errorMessage?: string | null;
}

export const LoginCard: React.FC<LoginCardProps> = ({ errorMessage }) => {
  return (
    <div className="w-full max-w-[420px] bg-white rounded-2xl border border-gray-200 p-8 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_12px_32px_-16px_rgba(16,24,40,0.12)]">
      <h1 className="text-2xl font-semibold tracking-tight text-gray-900 text-center">Sign in</h1>
      <p className="mt-2 mb-7 text-center text-sm leading-relaxed text-gray-500">
        Schedule email batches and follow every recipient from queued to sent.
      </p>

      {errorMessage && (
        <div className="mb-5 p-3 text-xs bg-red-50 text-red-700 border border-red-200 rounded-md">
          {errorMessage === 'oauth_config_missing'
            ? 'Google OAuth credentials not configured on backend (.env).'
            : errorMessage === 'oauth_failed'
            ? 'Google sign-in was cancelled or failed. Please try again.'
            : errorMessage === 'auth_failed'
            ? 'Authentication failed. Please try again.'
            : errorMessage}
        </div>
      )}

      <GoogleLoginButton />

      <p className="mt-5 text-center text-xs leading-relaxed text-gray-400">
        Reach-Inbox only reads your name, email and profile photo.
      </p>
    </div>
  );
};
