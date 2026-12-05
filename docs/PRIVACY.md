# Telemetry and the law

What EU law asks of Kinopeer's telemetry (the Telemetry milestone, decision log, 2026-12-05) and what the milestone does about each point. Written for maintainers and reviewers; what users are told is README → Privacy and security. It isn't legal advice: each statement was checked against the source it links on 2026-12-05, and a change to the telemetry, to a vendor's terms or to the law is checked again here, in the same PR.

## What is sent, from where, to whom

What is sent, the two switches and what is never collected: [SPEC.md → Telemetry](SPEC.md#telemetry), and the fields: the event contract ([#647](https://github.com/kinopeer/kinopeer/issues/647)). What matters here:

- **From** the server build's server, and from the page in the browser in both builds.
- **Through** Kinopeer's own relay: a route of the server build's server, a Cloudflare Worker for the WebUI build ([#644](https://github.com/kinopeer/kinopeer/issues/644)).
- **Identified by** a random install ID kept on the user's server or in their qBittorrent ([#642](https://github.com/kinopeer/kinopeer/issues/642)).

## ePrivacy: Article 5(3)

[Article 5(3) of the ePrivacy Directive](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:02002L0058-20091219) allows storing information in a user's terminal equipment, or gaining access to information stored there, only with the user's consent, given with clear and comprehensive information about the purposes, unless the access is for the sole purpose of transmitting a communication, or strictly necessary for an information society service the user explicitly asked for. Member States transpose it each in their own law.

**It applies to Kinopeer's telemetry**, read as the [EDPB Guidelines 2/2023 on its technical scope](https://www.edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf) (version 2.0, adopted 7 October 2024) read it:

- *Information*, not only personal data (paragraphs 7 to 12, quoting the CJEU in [Planet49, C-673/17](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:62017CJ0673)): a stack trace, a version or a count is covered.
- *Terminal equipment* is any equipment connected to a public communications network (paragraphs 13 to 17, where the examples include a network-attached storage device): the user's home server, its NAS or seedbox, and the device the browser runs on.
- *Gaining access* includes an entity distributing software that is stored on the device and then calls an API endpoint by itself, and JavaScript that has the browser send information (paragraph 33), through an SDK too (paragraph 34). Information the software produces on the device counts as stored, however briefly (paragraphs 36, 37 and 39, RAM included in 38), and sending it, or anything derived from it, off the device is access (paragraphs 44 and 53). The IoT case (paragraph 60) is the same pattern as a heartbeat: code on the device instructed to send what it produced.
- Storing the install ID nowhere in the browser ([#642](https://github.com/kinopeer/kinopeer/issues/642)) and setting no cookie doesn't change this: the server, too, is terminal equipment, and reading the ID and the rest to send them is the access.

**No exemption fits**, as far as could be checked (the Guidelines leave the exemptions to Member States' laws and their authorities, paragraphs 4 and 40):

- Transmission: the telemetry is a communication of its own, not the means of carrying another.
- Strictly necessary for a service the user explicitly asked for: the user asked for a web UI for qBittorrent, which works the same without telemetry. The Article 29 Working Party's [Opinion 04/2012 on the cookie consent exemption](https://ec.europa.eu/justice/article-29/documentation/opinion-recommendation/files/2012/wp194_en.pdf) found first-party analytics not strictly necessary (it suggested a future exemption for them, which the Directive never got). Error reports are no more necessary to the service than analytics; the security exemption that Opinion allows is for security the user asked for, such as a login's protection.

**Legitimate interests don't replace it.** Where Article 5(3) asks for consent, that step can't rest on another GDPR basis: Article 5(3) "shall take precedence over article 6 of the GDPR" for the storing or the access, and what is done with the data afterwards needs a basis of its own under Article 6 ([EDPB Opinion 5/2019 on the interplay of the ePrivacy Directive and the GDPR](https://www.edpb.europa.eu/system/files/documents/files/file1/201905_edpb_opinion_eprivacydir_gdpr_interplay_en_0.pdf), paragraphs 40 and 41).

**National laws and authorities** don't open a way either, in the two checked:

- France: the CNIL exempts audience measurement from consent, mobile apps included, when it is strictly limited to the publisher's own measurement of its site or app and produces anonymous statistics only ([CNIL: audience measurement](https://www.cnil.fr/fr/cookies-solutions-pour-les-outils-de-mesure-daudience); its [mobile app recommendation](https://cnil.fr/sites/cnil/files/2025-05/recommendation-mobiles-app.pdf), May 2025). Statistics across every install, sent to the software's maintainers rather than the person running it, fit that poorly, and per-install events under an ID aren't anonymous statistics. Nothing on error reports was found.
- Germany: the DSK's guidance on § 25 TDDDG reads "strictly necessary" as technical necessity, gives audience measurement no blanket exemption, names software functions outside websites (automatic updates, say) that read from a device as needing consent, and exempts only security the user benefits from, such as detecting failed logins ([DSK: Orientierungshilfe Digitale Dienste](https://datenschutzkonferenz-online.de/media/oh/OH_Digitale_Dienste.pdf), version 1.2, margin numbers 22, 24, 78, 83 and 87 to 90).
- No authority was found that exempts crash or error reports from consent.

**A change of the law is pending, not in force.** The Commission's Digital Omnibus ([COM(2025) 837](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:52025PC0837)) proposes moving the rule into the GDPR as a new Article 88a, with consent-free purposes that include aggregated audience measurement by the controller of an online service for its own use, and the security of a service the person asked for. As of 2026-12-05 it is still before Parliament, the Council adopted a negotiating position of its own on 2026-10-21, and no trilogue has started ([Parliament's Legislative Train](https://www.europarl.europa.eu/legislative-train/theme-a-new-plan-for-europe-s-sustainable-prosperity-and-competitiveness/file-digital-package)). Even as proposed, its audience exemption is for the controller of the service measuring its own audience, which for self-hosted software is arguably the person running it, not the maintainers. Revisit this file when it is adopted.

**So the access needs the user's consent** in the EU and EEA under the law as it stands, for both switches. A switch that is on until turned off isn't consent: the CJEU held that a pre-ticked box the user has to untick isn't ([Planet49](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:62017CJ0673), the ruling's first point, and paragraph 62, quoting GDPR Recital 32). Kinopeer departs from this on purpose: The decision, below.

## GDPR

[The GDPR](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32016R0679) applies to what Kinopeer's maintainers receive where it is personal data.

- **Personal data.** The install ID is an online identifier of one install, which is mostly one household's server; pseudonymised data stays personal data (Article 4(1), Recitals 26 and 30). Everything that carries the ID is treated as personal data.
- **Legal basis** for the processing after the access: legitimate interests (Article 6(1)(f)): knowing how many installs there are, how they're set up and used, which errors they hit and how fast the app is, to fix and develop a free app. The balancing: the red line keeps out everything that would tell who downloads what; the data is pseudonymous; the user can turn each switch off at any time. Reasonable expectations (Recital 47) are met by telling the user where they set Kinopeer up (below). This basis doesn't stand in for the ePrivacy consent above, which covers the step of taking the data off the device; it covers what the maintainers do with it afterwards.
- **Information** (Article 13), given when the data is first collected: the controller's identity and contact details; the purposes and the legal basis; the legitimate interests; the recipients (Sentry, PostHog); the retention; the right to object, to access and erase, to complain to a supervisory authority; transfers outside the EU. Where: README → Privacy and security, which says what is sent, to whom, how long it's kept and how to turn it off, and still lacks the controller's identity and contact, the legal basis and the legitimate interests, the rights and the transfers ([#654](https://github.com/kinopeer/kinopeer/issues/654)); onboarding has one line linking it ([#641](https://github.com/kinopeer/kinopeer/issues/641)); each switch's hint in Settings says what it sends, and "Show what is sent" shows it ([#652](https://github.com/kinopeer/kinopeer/issues/652)).
- **The right to object** (Article 21) to processing on legitimate interests has to be brought to the user's attention explicitly, at the latest at the first communication, and separately from other information (Article 21(4)): the onboarding line names the switches, and the switches are the objection, taking effect at once ([#641](https://github.com/kinopeer/kinopeer/issues/641)). **The onboarding line doesn't reach every install:** onboarding shows only when a step is missing (no TMDB key with the proxy off, or no Prowlarr address behind Kinopeer's own login; `setupSteps`), so Umbrel's package, an install the environment sets up and every install that updates never see it; see Open points.
- **The controller** is whoever decides on the telemetry: Kinopeer's maintainers, not the user who runs Kinopeer. Its identity and contact details have to be in the information above. A controller outside the EU that monitors the behaviour of people in the EU falls under the GDPR too (Article 3(2)(b)) and has to name a representative in the Union (Article 27), unless the processing is occasional and unlikely to result in a risk (Article 27(2)(a)): a daily heartbeat isn't occasional. Open point below.
- **IP addresses** aren't stored, but the vendors see one. The relay passes no browser's IP on ([#644](https://github.com/kinopeer/kinopeer/issues/644)): Sentry's tunnel, as its docs describe it, forwards the visitor's real IP address ([Sentry: tunneling](https://docs.sentry.io/platforms/javascript/configuration/tunneling/)), so the relay drops it rather than relying on Sentry's settings. Still, each call reaches the vendor from the address the relay calls from: in the server build, the user's own server, so the household's public IP; in the WebUI build, Cloudflare's. And the Worker itself sees each browser's IP, which Cloudflare's analytics keep as they do for the TMDB proxy (README → Privacy and security). Sentry can stop storing IP addresses per project, but derives a location from the IP first, even with that setting on ([Sentry: server-side scrubbing](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/)); PostHog's "Discard client IP data" drops the IP after its GeoIP enrichment has used it ([PostHog: data storage](https://posthog.com/docs/privacy/data-storage)), and new projects on EU Cloud discard IP addresses by default ([PostHog EU](https://posthog.com/eu)). So no IP is stored only with both settings on, and the location derived from it is kept no finer than the country ([#648](https://github.com/kinopeer/kinopeer/issues/648)) only if Sentry's derived location is scrubbed and PostHog's GeoIP properties beyond the country are dropped ([#643](https://github.com/kinopeer/kinopeer/issues/643), [#647](https://github.com/kinopeer/kinopeer/issues/647)).

## Sentry and PostHog as processors

Article 28 asks for a written contract with each processor, electronic form included (Article 28(3) and (9)).

- **Sentry.** Its [Data Processing Addendum](https://sentry.io/legal/dpa/) isn't part of the terms by itself: it's accepted electronically. Transfers to the US rest on the EU-U.S. Data Privacy Framework, with the Standard Contractual Clauses as the fallback; its [subprocessors](https://sentry.io/legal/subprocessors/) are listed. Sentry's [EU data region](https://docs.sentry.io/organization/data-storage-location/) is in Frankfurt and keeps the events (errors, transactions, spans, releases and source maps) there; it's chosen when the organization is created and can't be changed afterwards, and account data, organization settings, project metadata and usage data stay in the US whatever the region. Retention: 30 days on the free Developer plan, up to 90 on paid plans ([pricing](https://sentry.io/pricing/)).
- **PostHog.** Its [DPA](https://posthog.com/dpa) is self-serve: generated in PostHog's app and signed there, on every plan, the free one included ([PostHog: privacy](https://posthog.com/docs/privacy)). [EU Cloud](https://posthog.com/eu) runs in AWS's Frankfurt region and keeps the data in the EU, except for AI features (off by default there), traffic routed through Cloudflare, support staff outside the EU and the customer's own account data. Retention: a year on the free plan ([pricing](https://posthog.com/pricing)).

## What is required, and what the milestone does

| Requirement | Source | What the Telemetry milestone does |
| --- | --- | --- |
| Consent before taking information off the user's devices | ePrivacy Article 5(3); EDPB Guidelines 2/2023 | **Not met, by decision**: both switches on by default, the risk accepted (The decision, below) |
| A legal basis for the processing | GDPR Article 6(1)(f) | Legitimate interests, balanced above; the switches let the user object |
| Information when collected | GDPR Article 13 | **Partly**: README → Privacy and security, in part (#640; the rest is **open**, #654), the switches' hints (#641), "Show what is sent" (#652); the onboarding line (#641) only where onboarding shows (**open**, below) |
| The right to object, explicitly and separately | GDPR Article 21(4) | **Partly**: the switches, which stop sending at once (#641); the onboarding line only where onboarding shows (**open**, below) |
| The controller's identity and contact details | GDPR Article 13(1)(a) | **Open** (below) |
| A representative in the Union, for a controller outside it | GDPR Articles 3(2), 27 | **Open** (below) |
| Data minimisation, nothing that tells who downloads what | GDPR Article 5(1)(c) | The red line (SPEC.md → Telemetry); the event contract drops what isn't in it (#647); Sentry's scrubber (#643); the request tracing's spans carry route templates only, without hosts or query strings, since an outgoing call's full URL holds qBittorrent's and Prowlarr's addresses, a TMDB id or a search (#645) |
| No IP addresses stored, location no finer than the country | GDPR Article 5(1)(c) | The relay passes no browser's IP on (#644); Sentry's and PostHog's IP settings, Sentry's derived location scrubbed, PostHog's GeoIP beyond the country dropped (#643, #647); the Worker's Cloudflare analytics told in README (#644) |
| The ID in the user's hands | GDPR Article 5(1)(c) | The install ID on the server or in qBittorrent, one per install rather than per browser, with a reset (#642) |
| Contracts with the processors, the EU regions | GDPR Article 28; Chapter V | **Open**: the DPAs signed, Sentry's organization created in the EU region (below) |
| Retention stated | GDPR Article 13(2)(a) | README → Privacy and security: 30 days at Sentry, a year at PostHog, as their plans keep them |

## The decision: on by default, against this reading

The owner decided on 2026-12-05 to keep both switches on by default (decision log, 2026-12-05), knowing the check above: **it departs from what ePrivacy Article 5(3) likely requires in the EU and EEA, consciously.** Telemetry sent before the user turns a switch off is, on this reading, sent without the consent the law asks for; the switches, the onboarding line and README make it known and easy to stop, which lowers the risk and doesn't remove it.

The options were:

1. Opt-in, asked once in the existing onboarding with an equal choice to send or not, no new screen; existing installs stay off until turned on in Settings.
2. Error reports on by default, usage statistics opt-in: a smaller risk, though error reports have no exemption either.
3. Both on by default, accepting the risk, revisited when the Digital Omnibus is adopted (chosen).
4. Opt-in now, revisited with the Omnibus's final text.

Why the owner took the risk: telemetry that only those who opt in send tells little about how many installs there are and which errors they hit, and on by default with an opt-out is common among open-source tools. **Revisit** when the Digital Omnibus is adopted (its final text), when a supervisory authority or a user complains, or when guidance changes the reading above; options 1, 2 and 4 are the ways back.

## Open points

- **Telling every install:** the onboarding line reaches only the installs that see onboarding (GDPR Article 21(4) above), and the decision rules out a banner or a prompt after an update. Where the others are told, beyond README and the switches' hints, is for [#641](https://github.com/kinopeer/kinopeer/issues/641) to settle with the coordinator.
- **The controller's identity and contact details**, and the rest of Article 13's information (the legal basis and the legitimate interests, the rights, the transfers outside the EU), in README → Privacy and security, and **a representative in the Union** if the controller is established outside it: [#654](https://github.com/kinopeer/kinopeer/issues/654).
- **Retention** in README is what Sentry's and PostHog's free plans keep (above): a change of plan changes README and this file in the same PR.
- **The processor contracts and regions:** Sentry's DPA accepted and its organization created in the EU region (which can't be changed later), PostHog's DPA signed and its project in EU Cloud, before anything is sent: [#654](https://github.com/kinopeer/kinopeer/issues/654).
