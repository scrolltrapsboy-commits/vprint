# Google Login Setup for V PRINT

This guide explains how to add Google Sign-In using Google Identity Services (GIS).

## 1. Create OAuth Credentials
1. Go to Google Cloud Console and create or select a project.
2. Enable "Google Identity Services" and "Google People API" (optional).
3. Configure the OAuth consent screen for External or Internal users.
4. Create OAuth Client ID:
   - Application type: Web
   - Authorized JavaScript origins: `http://localhost:3000` (and your production domain)
   - Authorized redirect URIs: `http://localhost:3000/auth/google/callback`
5. Copy the Client ID.

## 2. Frontend Integration (GIS)
1. Add the script to your HTML:
   ```
   <script src="https://accounts.google.com/gsi/client" async defer></script>
   ```
2. Initialize GIS:
   ```
   google.accounts.id.initialize({
     client_id: "YOUR_CLIENT_ID",
     callback: handleGoogleCredential
   })
   google.accounts.id.renderButton(
     document.getElementById("googleLoginBtn"),
     { theme: "outline", size: "large", width: 240 }
   )
   ```
3. Implement `handleGoogleCredential(credentialResponse)` to send the ID token to your backend.

## 3. Backend Verification (Recommended)
1. Verify the ID token using Google libraries or JWT validation.
2. Create or update the user in your database.
3. Issue your own session or JWT token.

## 4. Environment Variables
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REDIRECT_URI`

## 5. Test Checklist
1. Sign in works on mobile and desktop.
2. Logout clears the session.
3. Expired tokens are rejected.
4. Profile menu reflects signed-in state.
5. Users can access Settings after sign-in.

If you want, I can wire the frontend button to GIS and add a backend verification stub next.
