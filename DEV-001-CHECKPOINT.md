# DEV-001 checkpoint

**Status** · ChristmasDraw v1.0.0 is ready for operator configuration and a public smoke test. Implementation, local QA and release preparation are complete.

- One TypeScript Worker with Static Assets, D1 migrations, Turnstile verification and bounded draw and cleanup schedules.
- Complete Polish and English flows for organizers and participants, private links, envelope disclosure, redraw protection and editable gift wishes.
- D1 batches serialize drawing, redrawing and disclosure. Revision checks close races with registration, removal and rescheduling. The initial committed draw sets the retention window.
- Local QA passed 21 unit and Workerd/D1 integration tests and 2 Playwright Chromium tests, along with TypeScript, local D1 migration and a production-config dry run.
- Browser QA used Chromium with desktop and mobile viewport sizes. Firefox, WebKit and in-app messaging browsers were not exercised in this environment. Turnstile validation used controlled replies; Cloudflare Cron propagation and live widget behavior require a public smoke test.
- Publication and deployment are pending. Set the D1 ID, public hostname, real Turnstile keys and genuine operator details before deployment. Review the privacy text for the actual operator.

**Next action** · Follow the deployment guide when public deployment is authorized.
