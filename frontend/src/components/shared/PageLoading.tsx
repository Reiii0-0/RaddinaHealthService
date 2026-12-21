import './PageLoading.css';

export function PageLoading({ fullPage = false, label = 'Memuat halaman…' }: {
  fullPage?: boolean;
  label?: string;
}) {
  const logo = (
    <img
      className="rhs-page-loading__logo"
      src={`${import.meta.env.BASE_URL}brand/raddina-loading-logo.png`}
      width={769}
      height={223}
      alt=""
    />
  );

  return (
    <div className={`rhs-page-loading${fullPage ? ' rhs-page-loading--full' : ''}`} role="status">
      <div className="rhs-page-loading__indicator" aria-hidden="true">
        <span className="rhs-page-loading__emblem-base">{logo}</span>
        <span className="rhs-page-loading__emblem-fill">{logo}</span>
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
}
