"use client";

import { KeyRound, X } from "lucide-react";
import { useRef } from "react";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";

type UserActionsProps = {
  userId: string;
  userName: string;
  active: boolean;
};

export function UserActions({ userId, userName, active }: UserActionsProps) {
  const passwordDialogRef = useRef<HTMLDialogElement>(null);

  return (
    <RowActionsMenu label={`Acoes do usuario ${userName}`}>
      <button
        className="ghost-button compact-button button-with-icon"
        type="button"
        onClick={() => passwordDialogRef.current?.showModal()}
      >
        <KeyRound aria-hidden="true" size={16} />
        Alterar senha
      </button>
      <form action="/api/users" method="post">
        <input type="hidden" name="action" value="status" />
        <input type="hidden" name="userId" value={userId} />
        <input type="hidden" name="active" value={active ? "false" : "true"} />
        <button className="ghost-button compact-button" type="submit">
          {active ? "Desativar" : "Ativar"}
        </button>
      </form>
      <dialog className="action-dialog" ref={passwordDialogRef} aria-labelledby={`password-title-${userId}`}>
        <div className="dialog-header">
          <div>
            <h2 id={`password-title-${userId}`}>Alterar senha</h2>
            <p className="dialog-description">{userName}</p>
          </div>
          <button
            className="icon-button"
            type="button"
            title="Fechar"
            aria-label="Fechar"
            onClick={() => passwordDialogRef.current?.close()}
          >
            <X aria-hidden="true" />
          </button>
        </div>
        <form
          className="form-stack"
          action="/api/users"
          method="post"
          onSubmit={(event) => {
            const data = new FormData(event.currentTarget);
            if (data.get("newPassword") !== data.get("confirmPassword")) {
              event.preventDefault();
              window.alert("A confirmacao nao confere com a nova senha.");
            }
          }}
        >
          <input type="hidden" name="action" value="reset_password" />
          <input type="hidden" name="userId" value={userId} />
          <label>
            Nova senha
            <input name="newPassword" type="password" autoComplete="new-password" minLength={8} required />
          </label>
          <label>
            Confirmar nova senha
            <input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} required />
          </label>
          <div className="dialog-actions">
            <button className="ghost-button" type="button" onClick={() => passwordDialogRef.current?.close()}>
              Voltar
            </button>
            <button className="primary-button" type="submit">Salvar nova senha</button>
          </div>
        </form>
      </dialog>
    </RowActionsMenu>
  );
}
