import { useState, type ReactNode } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { RaddinaMark } from '@/components/shared/RaddinaMark';
import './AuthPages.css';

interface AuthPageLayoutProps {
  children: ReactNode;
  panelTitle: string;
  panelAccent: string;
  notes: { title: string; detail: string }[];
}

export function AuthPageLayout({ children, panelTitle, panelAccent, notes }: AuthPageLayoutProps) {
  const baseUrl = import.meta.env.BASE_URL;

  return (
    <main className="rhs-auth" aria-labelledby="auth-title">
      <div className="rhs-auth__main">
        <header className="rhs-auth__brand">
          <a href={baseUrl} aria-label="Raddina Health Service, beranda">
            <RaddinaMark alt="Raddina Health Service" />
          </a>
        </header>
        <div className="rhs-auth__content">{children}</div>
      </div>

      <aside className="rhs-auth__editorial" aria-labelledby="auth-editorial-title">
        <img
          className="rhs-auth__photo"
          src={`${baseUrl}images/pharmacy-workbench.webp`}
          alt=""
          decoding="async"
        />
        <div className="rhs-auth__story">
          <h2 id="auth-editorial-title">
            {panelTitle}
            <em>{panelAccent}</em>
          </h2>
          <ul className="rhs-auth__notes">
            {notes.map(({ title, detail }) => (
              <li key={title}>
                <strong>{title}</strong>
                <p>{detail}</p>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </main>
  );
}

export function AuthError({ message }: { message: string }) {
  return (
    <p id="auth-error" className="rhs-auth__error" role="alert">
      <AlertCircle aria-hidden="true" size={18} />
      {message}
    </p>
  );
}

interface AuthPasswordFieldProps {
  id: string;
  autoComplete: 'current-password' | 'new-password';
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  hint?: string;
}

export function AuthPasswordField({ id, autoComplete, value, onChange, invalid, hint }: AuthPasswordFieldProps) {
  const [showPassword, setShowPassword] = useState(false);
  const hintId = hint ? `${id}-hint` : undefined;

  return (
    <div className="rhs-auth__field">
      <label htmlFor={id}>Kata sandi</label>
      <div className="rhs-auth__password">
        <input
          id={id}
          name="password"
          type={showPassword ? 'text' : 'password'}
          autoComplete={autoComplete}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? 'auth-error' : hintId}
        />
        <button
          type="button"
          onClick={() => setShowPassword((visible) => !visible)}
          aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
        >
          {showPassword ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
        </button>
      </div>
      {hint && <p id={hintId} className="rhs-auth__hint">{hint}</p>}
    </div>
  );
}
