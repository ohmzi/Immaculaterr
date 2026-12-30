const KEENABLE_PRIVACY_URL = 'https://docs.keenable.ai/data-privacy';

export function KeenablePrivacyNotice() {
  return (
    <p className="text-xs text-white/55 leading-relaxed">
      Keenable logs your search queries, the results, your IP address and user agent. Its terms set
      no fixed retention period.{' '}
      <a
        href={KEENABLE_PRIVACY_URL}
        target="_blank"
        rel="noreferrer"
        className="text-[#facc15] hover:text-[#fde68a] underline underline-offset-4"
      >
        Keenable data and privacy
      </a>
    </p>
  );
}

export function GoogleSearchShutdownNotice() {
  return (
    <p className="text-xs text-white/55 leading-relaxed">
      Google discontinues this API on 1 January 2027.
    </p>
  );
}
