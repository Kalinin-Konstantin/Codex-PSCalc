"use client";

import { useEffect, useState } from "react";
import { createClient } from "../lib/supabase/client";

export function AuthRecoveryRedirect() {
  const [isRecovering, setIsRecovering] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const isRecoveryLink = params.get("type") === "recovery";
    const hasRecoveryError = Boolean(params.get("error") || params.get("error_code"));

    if (!isRecoveryLink && !hasRecoveryError) return;

    setIsRecovering(true);

    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");

    if (!accessToken || !refreshToken || hasRecoveryError) {
      window.location.replace("/account/update-password?status=link_invalid");
      return;
    }

    const completeRecovery = async () => {
      const supabase = createClient();
      const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken
      });

      window.location.replace(error ? "/account/update-password?status=link_invalid" : "/account/update-password");
    };

    void completeRecovery();
  }, []);

  if (!isRecovering) return null;

  return (
    <div className="auth-recovery-overlay" role="status" aria-live="polite">
      <span className="auth-button-spinner" aria-hidden="true" />
      <span>Проверяем ссылку восстановления...</span>
    </div>
  );
}
