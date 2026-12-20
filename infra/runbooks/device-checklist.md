# R1-M16 phone checks

Use test accounts on HTTPS. Record the build and origin __________. Keep names, phone numbers, cookies and codes out of screenshots.

| Device and conditions | Tester and signature | Date | Model, OS and browser | Screenshot links | Result and issues |
| --- | --- | --- | --- | --- | --- |
| Android phone with 3 GB RAM, Chrome on slow 4G | | | | | |
| iPhone, installed Home Screen app | | | | | |

Repeat these checks on both phones. For Android, select slow 4G in Chrome remote DevTools and capture the setting. For iOS, inspect the installed app from Safari on a connected Mac.

| Check | Android | iOS |
| --- | --- | --- |
| Start with cleared test site data. Open the site twice. Check that the first visit has no install line. On Chrome use Install the app when offered. On iOS use Safari Share, Add to Home Screen. | [ ] | [ ] |
| Launch from the icon. Check the mark, standalone window, English and Hindi, light and dark, tap targets and wrapping at phone width. Capture the launch. | [ ] | [ ] |
| Sign in as staff, visit My Day, Leads and a programme. In DevTools check Cache Storage for public assets only. Confirm no API or staff response, including RSC. | [ ] | [ ] |
| Disconnect. Confirm the offline banner hides staff details. Open an uncached page and relaunch offline. Capture the bilingual fallback. Reconnect and use Try again. | [ ] | [ ] |
| Sign out while online. Inspect Cache Storage and IndexedDB on the sign-in screen. Capture only static-precache containing /offline and no databases. | [ ] | [ ] |
| Sign in as an applicant. Visit My account, Privacy and a programme. Repeat the storage inspection before and after sign-out. Capture both results. | [ ] | [ ] |
| Reopen offline after sign-out. Verify that no personal details are visible. Reconnect and verify that a private page requires sign-in. | [ ] | [ ] |

Record any failed step, device, build and retest evidence here __________.
