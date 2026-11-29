const logoSource = `${import.meta.env.BASE_URL}logo.png`

export function AccessBrand({ className = '' }: { className?: string }) {
  return (
    <div className={`access-brand ${className}`} data-access-brand="true" data-logo-tone="on-dark">
      <svg className="access-brand__logo" viewBox="0 0 1024 1024" role="img" aria-labelledby="access-brand-title">
        <title id="access-brand-title">SM&amp;A — Sistemas Elétricos e Automação</title>
        <defs>
          <filter id="access-logo-remove-white" colorInterpolationFilters="sRGB">
            <feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 -1 -1 -1 0 3" />
          </filter>
        </defs>
        <image href={logoSource} x="0" y="0" width="1024" height="1024" preserveAspectRatio="xMidYMid meet" filter="url(#access-logo-remove-white)" />
      </svg>
    </div>
  )
}
