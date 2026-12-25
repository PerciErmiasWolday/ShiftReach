export const AnalysisProblem = ({ error }: { error: Error }) => (
  <p role="alert" className="border-l-8 border-signal bg-sky-pale px-4 py-3">
    <span className="font-semibold">Totals and clashes are not available right now.</span>{' '}
    {error.message} Your schedule is still saved in this browser.
  </p>
)
