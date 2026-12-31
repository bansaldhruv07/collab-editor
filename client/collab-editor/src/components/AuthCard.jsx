import { Link } from "react-router-dom";
import Logo from "./Logo";

/** The frame around sign-in and registration. */
function AuthCard({ title, subtitle, children, footer }) {
  return (
    <main className="cv-auth">
      <div className="cv-auth-card anim-rise">
        <Link to="/" className="cv-brand" aria-label="Converge, home">
          <Logo />
          Converge
        </Link>
        <h1>{title}</h1>
        <p className="cv-auth-sub">{subtitle}</p>
        {children}
        <p className="cv-auth-foot">{footer}</p>
      </div>
    </main>
  );
}

export default AuthCard;
