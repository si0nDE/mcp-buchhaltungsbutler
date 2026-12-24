import { z } from "zod";
import { defineTool, OBJECT_OUTPUT_SHAPE, ok, type ToolDef } from "./types.js";

// Buchhalterische Sonderfälle und Kontierungstipps aus BuchhaltungsButlers Wissensdatenbank
// (wissen.buchhaltungsbutler.de), bewusst als Daten statt als Fließtext in jeder Tool-Beschreibung:
// get_booking_guide liefert den passenden Eintrag erst, wenn der Fall auftritt.
//
// Konten stehen so wie im Artikel: "SKR03 | SKR04" (z. B. 1360 | 1460). Eine Nummer ohne zweite Zahl heißt,
// dass der Artikel sie nur für SKR03 nennt; die SKR04-Nummer dann per list_posting_accounts (search) nachschlagen.
// Beträge in den Beispielen sind die des Artikels, Beispiele mit "(Beispiel des Konnektors)" sind eigene Rechenbeispiele.
// Das ist Kontierungshilfe, keine Steuerberatung - jeder Eintrag ist mit dem Steuerberater abzustimmen.

export interface BookingGuideEntry {
  id: string;
  titel: string;
  quelle: string;
  regeln: string[];
  buchungen?: string[];
  ablauf?: string[];
  achtung?: string[];
  konnektor?: string[];
}

const GELDTRANSIT = "Geldtransit 1360 | 1460";
const INTERIM = "Interimskonto / Kontierung nicht bekannt 1590 | 1370";

export const BOOKING_GUIDE: BookingGuideEntry[] = [
  {
    id: "abschreibung",
    titel: "Abschreibungen (AfA) berechnen und verbuchen",
    quelle: "Abschreibungen berechnen und verbuchen (11259650218013)",
    regeln: [
      "Bevorzugt die Anlagenverwaltung von BuchhaltungsButler nutzen (nur Oberfläche, keine API): sie bucht monatlich automatisch. Nur ohne Anlagenverwaltung von Hand buchen.",
      "Manuelle Buchung im erweiterten Buchen (add_free_postings) zum 31.12.: AfA-Aufwandskonto im Soll, Bestandskonto (Anlagekonto) im Haben, vat 0_none.",
      "Linear nach Nutzungsdauer. Ab einem Wert über 1.000 € gilt die amtliche AfA-Tabelle; bei geringwertigen Wirtschaftsgütern unter 1.000 € gibt es weitere Methoden (Sofortabschreibung, Sammelposten über 5 Jahre).",
      "Unterjährige Anschaffung: im ersten und im letzten Jahr nur die Nutzungsmonate. Erstes Jahr = Anschaffungsmonat bis Dezember, insgesamt Nutzungsdauer x 12 Monate, das letzte Jahr bekommt die Restmonate.",
      "Einmal jährlich oder monatlich abschreiben: mit dem Steuerberater klären.",
      "Degressive AfA (§ 7 Abs. 2 EStG, amtlicher Text gelesen 09.11.2026): für bewegliche Wirtschaftsgüter des Anlagevermögens, angeschafft oder hergestellt nach dem 30. Juni 2025 und vor dem 1. Januar 2028, höchstens das Dreifache des linearen Satzes und nicht mehr als 30 %. Elektrofahrzeuge im selben Zeitraum: 75 % im Anschaffungsjahr, dann 10, 5, 5, 3 und 2 % (§ 7 Abs. 2a EStG). Ob die Anlagenverwaltung von BHB die degressive Methode anbietet, ist nicht geprüft; die Wahl mit dem Steuerberater treffen.",
    ],
    buchungen: [
      "Beispiel Artikel: Schreibtisch 2.000 € netto, Nutzungsdauer 13 Jahre (Büroeinrichtung), gekauft im September. Anschaffung auf Büroeinrichtung (420 | 650) mit 19 % VSt. Jahresbetrag 2.000 / 13 = 153,84 €, Monatsbetrag 12,82 €, im ersten Jahr 4 Monate = 51,28 €.",
    ],
    achtung: [
      "Nicht manuell abschreiben, wenn die Anlage in der Anlagenverwaltung geführt wird: Doppelabschreibung.",
      "Die Nummer des AfA-Aufwandskontos steht im Artikel nicht im Text: per list_posting_accounts (search \"Abschreibungen\") nachschlagen. Beispiele SKR03 aus der Team-Übergabe: BGA 4830, Pkw 4832, Software 4822 (Thema anlagen_browser).",
      "Bestehende Anlagegüter aus einem Vorsystem in die Anlagenverwaltung übernehmen: Thema anlagen_browser.",
    ],
  },
  {
    id: "rap",
    titel: "Aktive und passive Rechnungsabgrenzungsposten (aRAP/pRAP)",
    quelle: "Aktive & passive Rechnungsabgrenzungsposten verbuchen (11278472921117)",
    regeln: [
      "Aufwand/Ertrag gehört in die Periode, in die er wirtschaftlich fällt, unabhängig vom Zahlungszeitpunkt (§ 252 Abs. 1 Nr. 5 HGB).",
      "aRAP: Zahlung im alten Jahr, Aufwand im neuen. Zahlung belegios gegen 980 (Aktive Rechnungsabgrenzung) ohne USt/VSt buchen, im neuen Jahr im erweiterten Buchen umbuchen.",
      "pRAP: Geldeingang im alten Jahr, Ertrag im neuen. Zahlung gegen 990 (Passive Rechnungsabgrenzung) buchen, im neuen Jahr umbuchen.",
      "Auch Jahresabos müssen periodengerecht aufgeteilt werden.",
    ],
    buchungen: [
      "aRAP (SKR03, Beispiel Artikel): Miete Januar 2021, im Dezember 2020 überwiesen, 1.190 € brutto, keine Rechnung. Dezember: Bank an 980, ohne USt/VSt. Januar (erweitert): 4210 Büromiete (Soll) an 980 (Haben) mit 19 % VSt.",
      "Jahresabo (Beispiel Artikel): 1.200 € für 12 Monate ab Oktober vorausbezahlt = 100 €/Monat. 3 Monate = 300 € Aufwand im ersten Jahr, 9 Monate = 900 € als aRAP, im zweiten Jahr als Aufwand umbuchen.",
      "pRAP (SKR03, Beispiel Artikel): Zinszahlung 500 € im Dezember für das neue Jahr, Zinsen USt-frei (§ 4 Nr. 8a UStG). Dezember: Bank an 990 ohne USt. Januar (erweitert): 990 (Soll) an 2650 Sonstige Zinsen und ähnliche Erträge (Haben) ohne USt.",
    ],
    achtung: ["Die Artikelbeispiele sind SKR03; die SKR04-Nummern per list_posting_accounts nachschlagen."],
  },
  {
    id: "auslagen",
    titel: "Auslagen, Spesen und Privateinlagen",
    quelle: "Auslagen, Spesen oder Privateinlagen buchen (11278919655965)",
    regeln: [
      "Auslagen/Spesen sind Vorauszahlungen eines Dritten (Inhaber, Gesellschafter, Mitarbeiter) für die Firma, die 1:1 erstattet werden.",
      "Bei regelmäßigen Auslagen je Inhaber/Gesellschafter/Mitarbeiter ein 'Sonstiges Basiskonto' als Auslagenkonto anlegen (create_account, type other). Vorlage Einzelunternehmen: Privateinlagen 1890 | 2180 (der Artikel nennt an einer Stelle 2190: prüfen), GmbH: Verbindlichkeiten gegenüber Gesellschaftern 730 | 3510.",
      "Mit 'Beleg erzeugt Zahlung' (receipt_creates_transaction) erzeugt die Belegzuweisung zum Auslagenkonto automatisch eine Zahlung samt Buchungsvorschlag. Der Kontostand zeigt die aufgelaufenen Auslagen. Eine Auslagenrechnung ist nicht nötig.",
      "Ausgleich der Auslagen: Geldabgang auf der Bank gegen Geldtransit (1360 | 1460) und eine manuelle Zahlung (Geldeingang) in gleicher Höhe auf dem Auslagenkonto, ebenfalls gegen Geldtransit.",
      "Ohne eigenes Basiskonto: Privateinlage im erweiterten Buchen, Einzelunternehmen Aufwand (Soll) an 1890 | 2180 Privateinlagen (Haben); GmbH Aufwand (Soll) an 730 | 3510 (Haben). Bei häufigen Fällen lieber ein Basiskonto anlegen.",
    ],
    buchungen: [
      "Beispiel Artikel: Porto 63,00 € von der Deutschen Post, privat bezahlt: Beleg dem Auslagenkonto zuweisen und auf 4910 Porto buchen; Erstattung 63,00 € Bank an Geldtransit 1360 und Auslagenkonto an Geldtransit 1360.",
    ],
    konnektor: [
      "create_account (type other, postingaccount_number, receipt_creates_transaction true), create_transactions für die manuelle Zahlung.",
      "Gemischter Bon (private und geschäftliche Positionen, privat bezahlt): prepare_mixed_receipt, generate_mixed_receipt, generate_and_upload_mixed_receipt erzeugen einen Auslagenbeleg mit geschwärzten privaten Positionen und Vorsteuer je Steuersatz; das Original bleibt in BHB (docs/gemischte-belege-faq.md). Der Upload gibt das Auslagenkonto der Person nur mit der Hausregel debitoren_kreditoren aus mit (Erkennung am Namen, abwählbar mit without_auslagenkonto); mit aktiv oder nicht gesetzt nicht, weil ein Beleg auf einem Konto mit 'Beleg erzeugt Zahlung' nicht kreditorisch gebucht werden kann. Danach liefert er booking_proposal: nur ein Vorschlag (Konto 4653 | 6643, Split je Steuersatz, neutraler Text), je nach Hausregel debitoren_kreditoren (set_policy, entspricht der BHB-Einstellung Debitoren und Kreditoren aktivieren): aktiv bucht den Beleg auf den Kreditor des Händlers (add_receipt_postings, Kreditor aus früheren Buchungen desselben Händlers abgeleitet oder mit creditor angegeben, debtor 10000) und die Zahlung gleicht nur aus (add_transaction_postings gegen den Kreditor, vat 0_none, Text Ausgleich Beleg); aus bucht die Zahlung, wobei es gar keine Zahlung geben kann, wenn nur Geschäftskonten angelegt sind (Weg: Auslagenkonto anlegen, freie Buchung gegen Privateinlagen, Erstattung abwarten); nicht gesetzt ist eine Entscheidung ohne Aufruf",
    ],
  },
  {
    id: "ist_versteuerer_debitoren",
    titel: "Debitoren-Buchhaltung als Ist-Versteuerer",
    quelle: "Besonderheiten bei der Debitoren-Buchhaltung als Ist-Versteuerer (11279492940061)",
    regeln: [
      "Ist/Soll wirkt nur bei debitorisch gebuchten Ausgangsrechnungen. Die fällige USt wird fiktiv bei der Auswertung berechnet, nicht hart gebucht.",
      "Zahlung gegen ein Debitorenkonto: ohne zugewiesenen Beleg wird zum Standard-Steuersatz der Einstellungen gerechnet, mit zugewiesenem debitorisch gebuchtem Beleg zu den Steuersätzen der Belegbuchung. Unterzahlung wird anteilig auf die Sätze umgelegt, Überzahlung zum Satz des Standarderlöskontos.",
      "Zahlung gegen den Debitor gebucht, Rechnung selbst nicht: Es fehlt der Erlös, daraus folgt aber NICHT, dass auch die USt fehlt. Dokumentiert ist, dass BHB bei Ist-Versteuerung die USt schon aus einer Zahlung gegen das Debitorenkonto ohne Beleg rechnet; für einen zugewiesenen, aber ungebuchten Beleg steht im Artikel nichts. Beobachtet am 24.12.2026 an zwei Rechnungen eines Kontos (vermutlich Ist-Versteuerung, Rechnung und Zahlung im selben Quartal): Der Quartalssaldo der USt 19 % (1776) war vor und nach der Nachbuchung gleich. Vor einer Aussage zur USt immer preview_vat_impact für den Zeitraum lesen und 'USt nicht fällig' (1766) mit get_account_ledger ansehen.",
      "Abgeleitet, nicht geprüft: Ohne Rechnungsbuchung nimmt BHB wohl den Standard-Steuersatz der Einstellungen. Bei 7 %, steuerfreien Umsätzen oder § 13b kann die USt dann falsch sein. Bei Soll-Versteuerung kommt die USt aus der Rechnungsbuchung und dürfte ohne sie fehlen.",
      "Im Hintergrund wird die USt von 'nicht fällig' (z. B. 1766 USt nicht fällig 19 %) auf 'fällig' (1776 USt 19 %) umgebucht.",
      "Ein Beleg hängt an der Zahlung, nicht an einer einzelnen Buchung. Mehrere Belege einer Zahlung nur bei gleichem Steuersatz (Berechnung nach FIFO); bei unterschiedlichen Sätzen die Zahlung aufteilen. Empfehlung: nur ein Beleg je Zahlung (DATEV überträgt nur einen Beleglink je Zahlung).",
      "Forderungsverlust: Rechnung erneut hochladen (möglichst als 'Forderungsausfall' beschriftet), datiert auf den Tag des Ausfalls, Betrag negativ, auf denselben Debitor gegen Forderungsverluste mit 19 % USt. buchen: Debitor ausgeglichen, USt nicht fällig ausgebucht.",
    ],
    achtung: [
      "Eine debitorisch gebuchte Ausgangsrechnung lässt sich NICHT über das erweiterte Buchen (add_free_postings) ausgleichen: es erfolgt keine Umbuchung der fälligen USt und der Beleg wird nicht automatisch ausgeglichen.",
      "Workaround (z. B. Verrechnung einer erhaltenen Anzahlung): sonstiges Basiskonto anlegen, dort eine Zahlung zum Buchungsdatum erzeugen, Beleg zuweisen, Debitor ausgleichen; eine zweite manuelle Zahlung gleicht den Saldo des Basiskontos aus und wird gegen das gewünschte Konto gebucht.",
    ],
    konnektor: ["add_transaction_postings mit receipt_id_by_customer je Split, nur Belege mit gleichem Steuersatz je Zahlung."],
  },
  {
    id: "differenzbesteuerung",
    titel: "Differenzbesteuerung (§ 25a UStG)",
    quelle: "Besonderheiten bei der Differenzbesteuerung (11279998187293)",
    regeln: [
      "Nur die Differenz zwischen Einkaufs- und Verkaufspreis wird besteuert; gilt für von Privat gekaufte bewegliche Gegenstände ohne Vorsteuerabzug (Gebrauchtwagen-, Kunst-, Secondhand-Handel). Vereinfachend immer 19 %.",
      "Aufzeichnungen getrennt führen: eigene Konten mit manage_posting_account anlegen, nicht als Automatikkonto. Wareneingang Einzeldifferenz und Gesamtdifferenz (Vorlage Wareneingang 3200 | 5200, Beispiel 3220), Erlöse Einzeldifferenz ohne USt und mit USt, Erlöse Gesamtdifferenz ohne USt und mit USt (Vorlage Umsätze/Erlöse 8200 | 4200, Beispiele 8220, 8225, 8221, 8226).",
      "Gesamtdifferenz (§ 25a Abs. 4 UStG): nur für Waren mit Einkaufspreis bis 750 € (§ 25a Abs. 4 Satz 2 UStG, seit 01.01.2025; amtlicher Text gelesen 09.11.2026), dann für alle solchen Waren im ganzen Besteuerungszeitraum, einmal jährlich ausgewiesen, Bindung für den Zeitraum.",
    ],
    buchungen: [
      "Einzeldifferenz (Beispiel Artikel): Notebook für 600 € von einer Privatperson gekauft: 600 € auf Wareneingang Einzeldifferenz, ohne USt/VSt. Verkauf für 900 €: Split 600 € (Einkaufspreis) auf Erlöse Einzeldifferenz ohne USt. und 300 € (Marge) auf Erlöse Einzeldifferenz mit USt. (19 % USt).",
      "Gesamtdifferenz: gleiches Schema, z. B. Verkauf 60 €: 45 € auf 8221 Erlöse Gesamtdifferenz ohne USt. und 15 € auf 8226 Erlöse Gesamtdifferenz mit 19 % USt.",
    ],
    achtung: [
      "Ob § 25a anwendbar ist, klärt der Steuerberater.",
      "Der BHB-Artikel nannte noch 500 € (Grenze bis 2024). Seit 2025 gelten 750 € (Viertes Bürokratieentlastungsgesetz).",
    ],
    konnektor: ["manage_posting_account (create), dann add_transaction_postings mit mehreren splits."],
  },
  {
    id: "amazon",
    titel: "Buchhaltung mit Amazon (Marktplatz-Konten, Payouts, Gebühren)",
    quelle: "Buchhaltung mit Amazon (11281029665309)",
    regeln: [
      "Je Marktplatz entsteht ein eigenes Zahlungskonto. Sein Kontostand ist die Kontrollsumme und soll nach einem vollständigen Settlement 0 € sein (Zahlungen eines Settlement Batch heben sich auf).",
      "Abweichung ist nicht zwingend ein Fehler: Zahlungen der Vorperiode gelöscht (dann Anfangsbestand einbuchen), Zahlungen auf den 'Backup'-Konten ('Amazon', 'Amazon_de Prod.', nicht löschen), fehlende Zahlungen oder Reports (Bericht erneut importieren).",
      "Payout: Abgang auf dem Amazon-Konto und Eingang auf dem Bankkonto beide gegen Geldtransit (1360 | 1460), ggf. ein eigenes Konto auf Basis von Geldtransit. Der Saldo muss 0 sein. Prüfen per Volltextsuche 'Payout'.",
      "Gebühren, die einem Umsatz zuzuordnen sind, werden vom Bruttoerlös als Teilbuchung abgesplittet. Konto in den Automatisierungsregeln hinterlegen (möglich: Nebenkosten des Geldverkehrs 4970 | 6855). Steuersatz laut Gebührenrechnung (früher Reverse Charge, weil Amazon im EU-Ausland tätig war: an die aktuelle Rechnung anpassen). Kreditorisch gebuchte Gebührenrechnung dem Payout der Periode zuordnen.",
      "Amazon Current Reserve Amount und die spätere Gutschrift (Previous Reserve Amount Balance) auf Durchlaufende Posten (1590 | 1370) buchen, nach der Wiedergutschrift ausgeglichen.",
      "Automatisieren: Ausgangsrechnungen debitorisch buchen oder per CSV importieren, Sammelfunktion, Automatisierungsregeln, Belegmatching über die Payment-Referenz (payment_reference am Beleg).",
    ],
    achtung: ["Kontierung vorab mit dem Steuerberater klären; Umsatzerlöse im EU-Versandhandel siehe Thema oss."],
  },
  {
    id: "steuersatz_5_5_10_7",
    titel: "Eingangsrechnungen mit 5,5 % und 10,7 % Vorsteuer",
    quelle: "Buchungen mit 10,7% und 5,5% USt/VSt erfassen (11281149705885)",
    regeln: [
      "Die Sätze 5,5 % und 10,7 % (typisch Landwirtschaft) sind nicht wählbar. Nur für Eingangsrechnungen gibt es einen Workaround über eine Teilbuchung.",
      "Zeile 1: Aufwand/Wareneingang mit dem Gegenkonto, Betrag netto, ohne Steuer (vat 0_none). Zeile 2: Abziehbare Vorsteuer (1570 | 1400) mit dem reinen Vorsteuerbetrag (5,5 % bzw. 10,7 % des Nettos), ebenfalls ohne Steuer.",
      "EÜR-Rechner buchen dasselbe an der Zahlung.",
    ],
    buchungen: ["Beispiel Artikel: Zahlung 1.213,25 € = 1.150,00 € auf 3200 Wareneingang (ohne USt/VSt) + 63,25 € auf 1570 Abziehbare Vorsteuer (ohne USt/VSt)."],
    achtung: ["Ausgangsrechnungen mit 5,5 % oder 10,7 % lassen sich in BuchhaltungsButler nicht verbuchen."],
    konnektor: ["add_transaction_postings oder add_receipt_postings mit zwei splits, beide vat 0_none. create_invoice warnt bei diesen Sätzen."],
  },
  {
    id: "gutschrift_verrechnen",
    titel: "Rechnung mit Gutschrift verrechnen",
    quelle: "Eine Rechnung mit einer Gutschrift verrechnen (11281267173277)",
    regeln: [
      "Gilt für Gutschriften, ähnlich für Rechnungskorrekturen/Stornorechnungen.",
      "Teilgutschrift mit Zahlung: Rechnung und Gutschrift beide der Zahlung zuweisen, die Zahlung auf Aufwand/Ertrag bzw. gegen Debitor/Kreditor kontieren.",
      "Vollständige Gutschrift ohne Zahlung, ohne Debitoren/Kreditoren: eine Zahlung über 0,01 € auf einem sonstigen Basiskonto in der Vergangenheit (vor Beginn der Buchhaltung, z. B. 01.01. des Vorjahres) anlegen, gegen das Interimskonto 1590 | 1370 buchen und Rechnung und Gutschrift zuweisen. Beide sind danach nicht mehr offen; weitere Rechnungen/Gutschriften lassen sich derselben Zahlung zuweisen.",
      "Vollständige Gutschrift ohne Zahlung, mit Debitoren/Kreditoren: eigenes Basiskonto (z. B. Interimskonto 1891 | 3631) mit 'Beleg erzeugt Zahlung'. Soll-Versteuerer: Zahlung zum Rechnungsdatum manuell anlegen, der Beleg ordnet sich zu. Ist-Versteuerer: Zahlung zum Gutschriftsdatum in Höhe der Ausgangsrechnung anlegen (die USt wird erst mit der Gutschrift fällig). Gutschrift dem Basiskonto zuweisen (Zahlung entsteht automatisch), beide Zahlungen gegen Debitor/Kreditor buchen.",
    ],
    buchungen: ["Beispiel Artikel: Zahlung 59,50 € mit zugewiesener Rechnung 119,00 € und Gutschrift 59,50 €, gebucht gegen das Debitorenkonto 10000."],
    konnektor: [
      "create_invoice_correction erzeugt die Rechnungskorrektur zu einer Ausgangsrechnung.",
      "Rechnung und Korrektur in derselben Zahlung (Bankbetrag schon netto nach Verrechnung): je Rechnung ein positiver Split, je Korrektur ein negativer Split, gleiches Konto und gleicher vat, receipt_id_by_customer des jeweiligen Belegs; die Summe der Splits ist der Bankbetrag. Beispiel: 238,00 + 357,00 − 11,90 − 23,80 = 559,30. In der BHB-Oberfläche so gebucht und über die Kontenblätter bestätigt (Korrektur erscheint als Soll-Zeile mit Beleg); über den Konnektor noch nicht geprüft. dry_run prüft nur lokal und beweist nichts über BHB: einen Umsatz buchen, das Kontenblatt prüfen, erst dann weitere.",
      "Rückfall, wenn BHB den gemischten Satz ablehnt: je Rechnung ein Split mit dem Betrag nach Verrechnung (hier 226,10 und 333,20), die Korrekturbelege nur der Zahlung zuordnen. Durchweg negative Splits lehnt BHB mit Fehler 27 ab.",
    ],
  },
  {
    id: "skonto",
    titel: "Erhaltenen und gewährten Skonto",
    quelle: "Erhaltenen und gewährten Skonto verbuchen (11281526395037)",
    regeln: [
      "Den Beleg nie um den Skonto mindern: er wird mit der Gesamtsumme als Erlös/Aufwand erfasst.",
      "Der Skonto kommt bei der Zahlung als Teilbuchung (Split) mit NEGATIVEM Betrag auf das Skontokonto (der negative Betrag tauscht Soll/Haben) und mit dem Steuersatz der Rechnung, damit USt/VSt korrigiert wird. Differenz = Rechnungsbetrag minus Zahlbetrag.",
      "Konten: Erhaltene Skonti 19 % Vorsteuer 3736 | 5736, Gewährte Skonti 19 % USt. 8736 | 4736 (Stichwort 'Erhaltene'/'Gewährte'/'Skonti').",
      "Kreditorisch gebuchter Beleg: in der ersten Zeile das Kreditorenkonto statt des Aufwandskontos. Debitorisch gebuchter Beleg: das Debitorenkonto statt des Erlöskontos.",
      "Bei Buchungen im Jahr 2020 (Mehrwertsteuersenkung) das allgemeine Konto 'Erhaltene Skonti'/'Gewährte Skonti' ohne festen Satz wählen: der Satz folgt dem Buchungsdatum.",
    ],
    buchungen: [
      "Beispiel des Konnektors: Eingangsrechnung 119,00 € brutto, 2 % Skonto = 2,38 €, bezahlt 116,62 €. Splits: 119,00 (Aufwand bzw. Kreditor, vat 19_pre) und -2,38 (Erhaltene Skonti, vat 19_pre). Die Summe der Splits muss dem Zahlbetrag entsprechen.",
    ],
    konnektor: [
      "Negativ ist nur der Skonto-Split. Die übrigen Splits einer Ausgangszahlung positiv geben und die Summe auf den Zahlbetrag bringen; ein durchweg negativer Satz wird von BuchhaltungsButler mit Fehler 27 abgelehnt (Summe stimmt nicht).",
      "Mit receipt_id_by_customer am Split den Beleg zuordnen, der ausgeglichen wird.",
    ],
  },
  {
    id: "dreiecksgeschaeft",
    titel: "Erwerb von Waren als letzter Abnehmer im Dreiecksgeschäft",
    quelle: "Erwerb von Waren im Dreiecksgeschäft (11281694063005)",
    regeln: [
      "Das DATEV-Automatikkonto 3553 | 5553 ist in BuchhaltungsButler deaktiviert, weil es die Steuer nicht korrekt aufschlüsselt.",
      "Ein individuelles Sachkonto anlegen (manage_posting_account), Vorlage Wareneingang 3200 | 5200 und kein Automatikkonto; empfohlen 3260 | 5260. Den Zahlbetrag bzw. Rechnungsbetrag darauf buchen.",
      "Danach im erweiterten Buchen 19 % USt und denselben Betrag als Vorsteuer buchen, Gegenkonto Interimskonto 1590 | 1370. Ergebnis in der USt-Voranmeldung: Kennziffern 66 und 69.",
    ],
    buchungen: [
      "Beispiel Artikel (1.000 € netto, 190 €): USt-Konto 1794 (Umsatzsteuer aus Erwerb als letzter Abnehmer innerhalb eines Dreiecksgeschäfts) gegen 1590 und Vorsteuer-Konto 1573 (Vorsteuer aus Erwerb als letzter Abnehmer innerhalb eines Dreiecksgeschäfts) gegen 1590, jeweils 190 €, Text 'Umsatzsteuer/Vorsteuer aus Dreiecksgeschäft', vat 0_none.",
    ],
    achtung: [
      "Im Bild des Artikels stehen beide Zeilen mit vertauschtem Soll/Haben (USt im Soll, Vorsteuer im Haben). Fachlich gehört die USt ins Haben und die Vorsteuer ins Soll, so wie im Neufahrzeug-Beispiel (eu_neufahrzeug). Mit dem Steuerberater prüfen.",
    ],
    konnektor: ["add_free_postings."],
  },
  {
    id: "eu_neufahrzeug",
    titel: "EU-Neufahrzeug-Erwerb von Lieferanten ohne USt-ID",
    quelle: "EU Neufahrzeug-Erwerb v. Lieferanten o. USt. ID (11281833740189)",
    regeln: [
      "Das Automatikkonto 3440 | 5440 ist gesperrt. Ein neues Sachkonto auf einer Vorlage anlegen, die kein Automatikkonto ist; empfohlen 3250 | 5250 auf Basis Wareneingang 3200 | 5200.",
      "Kaufpreis auf dieses Konto buchen (Bankkonto oder kreditorisch am Beleg).",
      "Im erweiterten Buchen 19 % USt abführen und denselben Betrag als Vorsteuer abziehen, Gegenkonto Interimskonto 1590 | 1370. Der Artikel nennt als Ausweis in der USt-Voranmeldung die Felder 61 und 94; mit dem Workaround über 1784 und 1584 weist die Zuordnungstabelle jedoch Kz 96 (USt) und Kz 61 (VSt) aus: vor der Übermittlung in der USt-VA-Vorschau prüfen.",
    ],
    buchungen: [
      "Beispiel Artikel (190 €): 1590 (Soll) an 1784 Umsatzsteuer aus EU-Erwerb von Neufahrzeugen von Lieferanten ohne USt-ID (Haben); 1584 Abziehbare Vorsteuer aus innergemeinschaftlichem Erwerb von Neufahrzeugen (Soll) an 1590 (Haben); beides vat 0_none.",
      "Laut Zuordnungstabelle der USt-VA (get_ustva_position) landet 1784 in Kz 96 und 1584 in Kz 61; Kz 94 gehört zum gesperrten Automatikkonto 3440 | 5440.",
    ],
    konnektor: ["manage_posting_account (create), add_free_postings."],
  },
  {
    id: "geldtransit",
    titel: "Geldüberträge zwischen Zahlungskonten",
    quelle: "Geldüberträge zwischen Zahlungskonten verbuchen (11281936719005)",
    regeln: [
      "Die direkte Buchung von einem Zahlungskonto gegen ein anderes ist gesperrt, weil jedes Konto anhand seiner Kontoauszüge gebucht wird (sonst würde eine Seite doppelt gebucht).",
      `Beide Seiten über das Interimskonto ${GELDTRANSIT} buchen: Geldabgang (z. B. Bank) gegen Geldtransit; der Geldeingang (Kasse, Auslagenkonto, PayPal, Kreditkarte) als manuelle Zahlung gegen Geldtransit.`,
      "Typische Fälle: Kasse einzahlen oder abheben, Kreditkartenabrechnung (Bank an Kreditkarte), PayPal-Transfer, Auslagenerstattung. Das Konto Geldtransit muss in der SuSa ausgeglichen sein. Als Buchungstext z. B. 'Geldtransit', 'Bank an Kasse', 'Auslagenerstattung'.",
    ],
    konnektor: ["create_transactions für die manuelle Gegenzahlung, add_transaction_postings mit postingaccount 1360 | 1460 und vat 0_none."],
  },
  {
    id: "prepaid",
    titel: "Lieferanten mit Prepaid-Guthaben (z. B. Deutsche Post, Google Ads)",
    quelle: "Lieferanten mit Prepaid-Guthaben buchen (11282126009373)",
    regeln: [
      "Das Prepaid-Konto als sonstiges Basiskonto mit 'Beleg erzeugt Zahlung' führen (create_account, type other, receipt_creates_transaction true). Der Kontostand ist das Guthaben.",
      "Einzahlung: manuelle Zahlung auf dem Prepaid-Konto; Bankabgang und Prepaid-Zugang beide gegen Geldtransit.",
      "Lieferantenrechnung dem Prepaid-Konto zuweisen: es entsteht eine Zahlung, die das Guthaben mindert; diese auf den Aufwand buchen. So wird die Vorsteuer erst bei Leistung und Rechnung gezogen, nicht bei der Aufladung.",
    ],
    achtung: [
      "Nur korrekt für Guthaben, das für unterschiedliche Leistungen genutzt und im Zweifel zurückgefordert werden kann. Eine Prepaid-Waschkarte ist ein Einzweck-Gutschein (§ 3 UStG): dort wird die Vorsteuer schon bei der Aufladung abgezogen.",
    ],
  },
  {
    id: "lohn",
    titel: "Lohnbuchhaltung erfassen",
    quelle: "Lohnbuchhaltung in BuchhaltungsButler erfassen (11282286368541)",
    regeln: [
      "Ohne Lohnimport: Zahlungen gegen Aufwandskonten buchen. Gehälter 4120 | 6020, die Lohnsteuer auf dasselbe Konto wie das Gehalt, Sozialversicherung auf Gesetzliche soziale Aufwendungen 4130 | 6110. Zahlung der Lohnsteuer zum 10.01. für Dezember abgrenzen.",
      "Mit Buchungsjournal (CSV über den Datenimport, bei TAXMARO automatisch) oder durch den Steuerberater: Aufwand Gehalt (4120 | 6020) an Verbindlichkeiten aus Lohn und Gehalt (1740 | 3720) im erweiterten Buchen.",
      "Dann die Zahlungen auf der Bank NICHT erneut als Aufwand buchen, sondern gegen die Verbindlichkeitskonten: Lohn und Gehalt 1740 | 3720, Lohn- und Kirchensteuer 1741 | 3730, soziale Sicherheit 1742 | 3740.",
      "Praxis: ein Lohnverrechnungskonto 1755 | 3790 zwischen Aufwand und Verbindlichkeiten schalten; nach den Zahlungen ist es im Soll und Haben ausgeglichen.",
    ],
    buchungen: [
      "Beispiel Artikel mit Verrechnungskonto (Beträge): 1755 (Soll) an 1740 (Haben) 1.671,10 €; 1755 an 1741 657,10 €; 1755 an 1742 471,80 €; 4120 Gehälter (Soll) an 1755 (Haben) 2.800,00 € (Summe der Verbindlichkeiten = Brutto). Alles vat 0_none.",
    ],
    konnektor: ["add_free_postings."],
  },
  {
    id: "mwst_senkung_2020",
    titel: "Mehrwertsteuersenkung 2020 (16 %/5 %) - nur für Altjahre 2020/2021",
    quelle: "Software-Änderungen | Mehrwertsteuersenkung 2020 (11282864819357)",
    regeln: [
      "01.07.-31.12.2020 galten 16 % statt 19 % und 5 % statt 7 %. In BuchhaltungsButler folgen die 'impliziten' Sätze '19/16 %' und '7/5 %' dem Buchungs- bzw. Leistungsdatum; 'explizite' Sätze (unter 'alte Steuersätze') lösen immer den alten Satz aus.",
      "Das abweichende Leistungsdatum beeinflusst den Satz nur bei Belegen, die debitorisch/kreditorisch gebucht sind. Sonst gilt das Buchungs- bzw. Zahlungsdatum. EÜR ohne Debitoren/Kreditoren: den expliziten (alten) Satz wählen, z. B. bei einer Rechnung aus Juni 2020, bezahlt im Juli.",
      "Konten mit '19/16 %' im Namen lassen sich nur mit dem impliziten Satz buchen. Für 19 % nach dem 01.07.2020 das Konto ohne Satz im Namen wählen (z. B. 'Umsätze / Erlöse').",
      "Eine Rechnung mit 19 % und 16 % lässt sich nur splitten, wenn Leistungs- bzw. Buchungsdatum nach dem 01.07.2020 liegt. Anzahlung im Juni für eine Leistung im Juli: auf Interimskonto 1590 buchen und im Juli umbuchen.",
      "Rechnungskorrekturen frühestens mit der USt-Voranmeldung für Juli verbuchen. Buchungsschlüssel (BU) bleiben die der DATEV; individuelle Schlüssel im 50er Bereich (§ 13b 19 %, i.g.E. explizit, aufzuteilende Vorsteuer) muss der Steuerberater vor dem Import anlegen.",
    ],
    konnektor: [
      "date_delivery (receipts) und date_of_supply (Rechnungen) werden übernommen, wenn sie im API-Format vorliegen und nicht nach dem Beleg-/Rechnungsdatum liegen.",
      "Ob die API-Codes 19_*/7_* sich wie die impliziten Sätze verhalten, ist nicht dokumentiert: bei 2020er Daten prüfen, bevor gebucht wird.",
    ],
  },
  {
    id: "storno_ruecklastschrift",
    titel: "Stornos, Rücklastschriften und Teilgutschriften",
    quelle: "Stornos oder Rücklastschriften erfassen (11320416257693)",
    regeln: [
      "Ursprüngliche Zahlung schon verbucht: die Rückzahlung gegen dasselbe Aufwands-/Erlöskonto mit demselben Steuersatz buchen. Soll und Haben vertauschen sich, Aufwand/Erlös und USt/VSt werden gemindert.",
      "Ursprüngliche Zahlung noch nicht verbucht: Zahlung und Rechnungskorrektur/Gutschrift beide ohne Steuer auf ein Interimskonto (1590) buchen: erfolgsunwirksam, keine Steuer.",
      "Rücklastschriftgebühren per Split auf Nebenkosten des Geldverkehrs (4970 | 6855) abgrenzen, damit Last- und Gutschrift gleich hoch sind und das Konto ausgeglichen ist.",
      "Teilgutschrift: den ursprünglichen Betrag auf das Erlös-/Aufwandskonto buchen und die Teilgutschrift ebenfalls dagegen, beide mit gleichem Steuersatz.",
    ],
    buchungen: [
      "Beispiel Artikel: Abbuchung 83,00 € = 80,00 € Abschlagszahlung Strom auf 4240 (19 % VSt) + 3,00 € Rücklastschriftgebühren auf 4970 (ohne USt).",
      "Beispiel Artikel: Einnahme 150,00 € auf 8400 (19 % USt), Storno -150,00 € ebenfalls auf 8400 (19 % USt). Teilgutschrift: 250,00 € und -50,00 € auf 8400 (19 % USt).",
    ],
    konnektor: [
      "Per API die Splitbeträge positiv geben; die Richtung folgt der Zahlung (ein Storno ist eine Zahlung in Gegenrichtung).",
      "Gutschrift ohne Zahlung: Thema gutschrift_verrechnen.",
    ],
  },
  {
    id: "trinkgeld",
    titel: "Trinkgeld",
    quelle: "Trinkgeld verbuchen (11320758964381)",
    regeln: [
      "Trinkgeld im Rahmen eines Geschäftsessens ist Betriebsausgabe, wenn es angemessen ist (5-15 %) und nachgewiesen wird: Quittierung durch die Servicekraft, gesonderter Ausweis auf der Kreditkartenabrechnung oder Eigenbeleg.",
      "Buchung: Teilbuchung in der Transaktion, zweite Zeile 'Trinkgeld' auf Bewirtungskosten, Steuer 'keine USt.' (0_none), Betrag = Trinkgeld; der Betrag der ersten Zeile mindert sich entsprechend. Beide Zeilen stehen auf Bewirtungskosten.",
    ],
    konnektor: [
      "Der Konnektor prüft bei 4650/4654 (SKR04 6640/6644) die 70/30-Aufteilung über die gebuchten Beträge. Ein Trinkgeld-Split auf 4650 zählt dabei zum abziehbaren Teil: die 70/30-Aufteilung auf den Gesamtbetrag inklusive Trinkgeld abstimmen (im Zweifel mit dem Steuerberater).",
    ],
  },
  {
    id: "split_buchung",
    titel: "Mehrere Konten oder Steuersätze, Saldierung von Forderung und Verbindlichkeit",
    quelle: "Verschiedene Buchungskonten oder Steuersätze bebuchen (11321777612957)",
    regeln: [
      "Ein Beleg/eine Zahlung mit unterschiedlichen Kostenarten oder Steuersätzen wird gesplittet. Auch Skonto läuft über einen Split.",
      "BuchhaltungsButler leitet Soll/Haben aus Geldeingang bzw. Geldausgang ab; ein negativer Teilbetrag kehrt die Stellung um.",
      "Saldiert ein Lieferant, der zugleich Kunde ist, Forderung und Verbindlichkeit und zahlt nur die Differenz, buchen Sie die Zahlung als Split: Kundenrechnung als Erlös, die Lieferantenrechnung mit negativem Betrag.",
    ],
    buchungen: [
      "Beispiel Artikel: Geldeingang 50 €, zugewiesene Belege 100 € und 50 €: Split 100,00 € auf 8400 (19 % USt) und -50,00 € auf 3400 Wareneingang (19 % VSt). Die Summe der Splits ergibt den Zahlbetrag.",
    ],
    konnektor: ["add_transaction_postings: negativer Betrag nur im Saldierungs-Split, Summe = Transaktionsbetrag."],
  },
  {
    id: "oss",
    titel: "One-Stop-Shop (OSS) im EU-Versandhandel",
    quelle: "Vorbereitung der OSS-Meldung in der Buchhaltung (11322803594269)",
    regeln: [
      "Ab der EU-weiten Lieferschwelle von 10.000 € für grenzüberschreitende B2C-Umsätze wird im Zielland besteuert; mit OSS meldet man alle EU-Umsätze gebündelt beim BZSt.",
      "Einrichtung (nur Oberfläche): Steuerliche Einstellungen, OSS Einstellungen: OSS aktivieren, Herkunftsländer mit USt-ID/Steuernummer hinterlegen (für den DATEV-Export zwingend), Zielländer eingrenzen, Standard-Umsatzart wählen. Ohne Aktivierung lehnt die API OSS-Buchungen ab.",
      "Buchen: OSS-Steuerschlüssel setzen (API: vat_oss_deli_deeu, vat_oss_deli_eueu, vat_oss_deli_eude, vat_oss_deli_eude_19, vat_oss_serv_deeu, vat_oss_serv_eueu) mit Herkunftsland, Zielland und dem Steuersatz des Ziellandes. Die Steuer wird automatisch auf das Sammelkonto für im Ausland steuerpflichtige Umsätze gebucht, egal ob DATEV-Standard-OSS-Erlöskonten oder eigene Erlöskonten (z. B. 'Erlöse PL/OSS') genutzt werden.",
      "Satzarten der OSS-Auswertung: Fernverkauf (Inland), Fernverkauf (Auslandslager), Dienstleistung, Fernverkauf (EU an EU).",
      "Meldung quartalsweise bis Ende des Folgemonats, keine Dauerfristverlängerung, Nullmeldungen sind nötig. Es gibt keine elektronische Schnittstelle zum BZSt: die CSV der OSS-Auswertung (Abschluss, nur Oberfläche) ist im BZSt-Format zum Hochladen.",
      "Unterjähriger Wechsel auf OSS: bisherige Erlöskonten ggf. bis zum Jahreswechsel fortführen und mit dem Steuerberater abstimmen. CSV-Import von OSS-Buchungen mit Konfiguration 5.",
    ],
    achtung: [
      "API-Fehler: 47 Steuersatz fehlt, 48 Satz im Zielland zum Lieferdatum nicht gültig, 49 Länder fehlen, 50 Ursprungs- und Bestimmungsland identisch, 51 Nicht-EU-Land, 52 OSS nicht aktiviert oder keine USt-ID, 53 keine USt-ID/Steuernummer fürs Abgangsland, 54/55 Land nicht als Abgangs- bzw. Zielland konfiguriert.",
      "Die OSS-Auswertung selbst steht nicht in der API. Die Themen gehen tief ins Umsatzsteuerrecht: Steuerberater einbeziehen (§ 6 StBerG).",
    ],
    konnektor: ["Splitfelder oss_origin_country, oss_destination_country, oss_vat_rate bei add_receipt_postings/add_transaction_postings/add_free_postings; der Konnektor prüft sie vorab."],
  },
  {
    id: "ausland_ust",
    titel: "Umsatzsteuerpflicht in einem anderen Land (ohne OSS-Fall)",
    quelle: "Was muss ich beachten, wenn ich in einem anderen Land umsatzsteuerpflichtig bin? (11407622675485)",
    regeln: [
      "Direkt gebucht werden kann nur deutsche USt. Für ein weiteres Land: individuelles Erlöskonto anlegen (z. B. 8201 'Erlöse 23 % USt. PL', Vorlage 8200 Umsätze/Erlöse 0 % USt), alle Umsätze brutto ohne Steuerschlüssel (0_none) darauf buchen.",
      "Am Monatsende die anzumeldende USt aus dem Kontenblatt/der SuSa errechnen (brutto / 1,23 x 0,23) und im erweiterten Buchen umbuchen: Erlöskonto (Soll) an 1767 Umsatzsteuer aus im anderen EU-Land steuerpflichtigen Lieferungen (Haben), Text z. B. 'Umbuchung Umsatzsteuer Polen'.",
    ],
    buchungen: ["Beispiel Artikel: Umsatz 1.230,00 € brutto laut Kontenblatt 8201: 1.230 / 1,23 = 1.000 x 0,23 = 230,00 € USt."],
    konnektor: ["Kontenblatt per get_account_ledger, Umbuchung per add_free_postings (vat 0_none). Für B2C-EU-Umsätze im OSS-Verfahren: Thema oss."],
  },
  {
    id: "reverse_charge_drittland",
    titel: "Eingangsrechnung ohne USt von einem Anbieter außerhalb der EU (z. B. SaaS aus den USA), § 13b UStG",
    quelle: "Übergabe des Teams (09.10.2026): Gesetzestext § 3, § 3a, § 13b, § 15 UStG auf gesetze-im-internet.de gelesen, Buchungen im Kontenblatt beobachtet. Kein BHB-Artikel, keine Steuerberatung",
    regeln: [
      "Auslandsbeleg ohne ausgewiesene USt nicht automatisch mit 0_none buchen. Erst prüfen: Sitz des Leistenden (kein Sitz, keine Betriebsstätte im Inland, § 13b Abs. 7), EU oder Drittland, sonstige Leistung an einen Unternehmer (§ 3a Abs. 2: Ort ist dort, wo der Empfänger sein Unternehmen betreibt) statt Warenlieferung (Einfuhr-USt, anderer Fall). Weist der Beleg deutsche USt aus, gibt es kein Reverse Charge.",
      "Drittland, sonstige Leistung (SaaS-Abo, Online-Dienst, Lizenz, Beratung): § 13b Abs. 2 Nr. 1 UStG, der Empfänger schuldet die Steuer, die Vorsteuer ist nach § 15 Abs. 1 Nr. 4 abziehbar, die Zahllast ist neutral. EU-Anbieter: § 13b Abs. 1 (Konnektor-Code 19_both_1 / 19_both_506, Sachverhalt 7). In der USt-VA landet 19_both_511 in der Zeile \"Andere Leistungen (§ 13b Abs. 2 Nr. 1, 2, 4 bis 11)\" (Kz 84/85), 19_both_506 in \"übriges Gemeinschaftsgebiet (§ 13b Abs. 1)\" (Kz 46/47); die Vorsteuer beider steht in Kz 67 (Achtung).",
      "Im Gesetzestext nicht verlangt: ein Hinweis 'Reverse Charge' auf dem Beleg, eine USt-IdNr. des Leistenden, eine Zahlung vor dem Vorsteuerabzug (Ausnahme Vorauszahlung, § 13b Abs. 4). Ein Hinweis auf dem Beleg ist aber ein gutes Plausibilitätssignal (get_receipt mit extract_text).",
      "Zweite Route (NICHT verifiziert): das DATEV-Automatikkonto 3125 | 5925 \"Leistungen eines im Drittland ansässigen Unternehmers 19/16 % VSt. und 19/16 % USt.\" (laut Kontenzuordnung Kz 84, get_ustva_position); das BuchhaltungsButler-Wiki bucht Auslandsrechnungen so. Der Wiki-Artikel äußert sich nicht zu Reverse-Charge bei Drittlandrechnungen, ist also keine Grundlage dafür. Geprüft und im USt-VA-Entwurf bestätigt ist nur die Route über vat 19_both_511.",
      "Konnektor: vat 19_both_511 (im Dialog \"Zahlung buchen\" die Option \"Drittland (§ 13b Abs. 2 Nr. 1)\", beobachtet 10.10.2026) setzt Steuerschlüssel 511 mit den Steuerkonten 1577 (Vorsteuer § 13b) und 1787 (USt § 13b); die Steuer wird aus dem Buchungsbetrag zurückgerechnet (100,00 € brutto-Betrag gebucht = 19,00 € Steuer, beobachtet im Kontenblatt).",
      "Steuerentstehung nach Gesetz: mit Rechnungsausstellung, spätestens mit Ablauf des Folgemonats der Leistung (Abs. 2 Nr. 1); bei EU-Anbietern mit Ablauf des Voranmeldungszeitraums der Leistung (Abs. 1). BHB bucht nach Zahlungsdatum. Liegen Rechnung und Zahlung in verschiedenen Quartalen oder Jahren, weicht die Meldeperiode ab; die Zahllast bleibt neutral. Das dem Nutzer melden, die Entscheidung liegt bei ihm und dem Steuerberater. Nichts selbst umdatieren.",
    ],
    ablauf: [
      "1. Beleg lesen: get_receipt mit extract_text: true (Parameter heißt id_by_customer). Datum, Leistungszeitraum, Betrag, Währung, Hinweis, Empfänger-USt-IdNr.",
      "2. Betrag prüfen: Fremdwährungsbetrag / Kurs = Euro-Betrag (±0,01 €). Kurs mit den Nachbarbelegen desselben Lieferanten vergleichen; weicht er um mehr als etwa 5 % vom Median ab, den Abbuchungsbetrag gegen den Bank-/Kartenumsatz prüfen. Nie automatisch korrigieren, nur melden (Thema fremdwaehrung).",
      "3. Zahlung per Karte/Bank vorhanden: add_transaction_postings mit einem Split (amount = Euro-Betrag der Zahlung, postingaccount = Aufwandskonto, vat 19_both_511, receipt_id_by_customer = Beleg). Privat bezahlt: add_free_postings, Soll Aufwandskonto an Haben 1890 (Privateinlage), vat 19_both_511, Datum = Zahlungsdatum, amount als String (\"52.33\"); danach assign_receipt_to_free_posting (receipt_id_by_customer, posting_id_by_customer).",
      "4. Prüfen: get_account_ledger auf dem Aufwandskonto und auf 1787 (Pflicht: postingaccount_number, date_from, date_to); Steuer = 19 % vom Buchungsbetrag (52,33 € gebucht = 9,94 €).",
      "Falsch als 0_none gebucht: cancel_posting (Typ free, confirm false, date_from und date_to Pflicht) zeigt in der Vorschau alle Felder; Daten notieren, BHB führt kein Änderungsprotokoll. Dann confirm true, mit dem richtigen Schlüssel neu buchen, Beleg neu zuordnen und im Kontenblatt prüfen.",
      "Rechnung noch nicht bezahlt: Beleg hochladen, aber nicht buchen (EÜR/Ist: ohne Zahlung keine Ausgabe). Rechtlich ist die Steuer mit der Rechnung entstanden, BHB meldet sie erst bei Zahlung. Hinweis an den Nutzer. Gegenstück: Thema ust_va_zm (Warnung 'nicht verbuchte Belege', Kreditoren-Buchung bei Bilanzierern).",
      "Rechnung über 0,00 (Guthabenverrechnung, Wechsel der Nutzerzahl): es floss kein Geld, kein Beleg und keine Buchung nötig. Guthaben mindert die Folgerechnung. Pro-rata-Rechnung (verbleibende minus ungenutzte Zeit): Summe der Zeilen = Zahlbetrag prüfen, der Netto-Zahlbetrag ist ein Beleg.",
    ],
    achtung: [
      "VERIFIZIERT am 10.10.2026 im USt-VA-Entwurf (Jahr 2026) eines Accounts mit Buchungen beider Schlüssel: die Steuer der Buchungen mit Schlüssel 506 ergab genau den Wert in Kz 47, die mit 511 genau den Wert in Kz 85, beide zusammen genau Kz 67 (Summen der Kontenblätter von 1787 nach Steuerschlüssel). Beschriftung Kz 84/85: 'Andere Leistungen (§ 13b Abs. 2 Nr. 1, 2, 4 bis 11 UStG)'. NICHT geprüft: 19_both_1 und die 65xx-/app-Varianten. Den Entwurf vor der Übermittlung trotzdem in der Oberfläche ansehen (Thema ust_va_zm).",
      "Verwaltungsauffassung (UStAE 13b.1, 13b.15, 3a.12) wurde nicht gelesen. Sekundärquellen (Merkblätter) nennen teils 'Ablauf des Voranmeldungszeitraums' für alle Auslandsleistungen, der Gesetzestext trennt EU und Drittland. Ist der Leistende in Deutschland registriert und weist USt aus, greift § 13b nicht: Plausibilität prüfen.",
      "Sonderfälle (Telekommunikation, Plattformen, Abs. 2 Nr. 12, Abs. 6, Dauerleistungen über ein Jahr nach Abs. 3) gesondert prüfen. Verbindlich sind Finanzamt oder Steuerberater.",
    ],
    konnektor: [
      "add_transaction_postings, add_free_postings, assign_receipt_to_free_posting, cancel_posting, get_account_ledger, get_receipt. list_receipts: Filter counterparty und limit greifen, ein Parameter search wird ignoriert.",
      "add_transaction_postings und add_free_postings warnen (auch mit dry_run, nur Hinweis, nichts wird geändert) bei einem §13b-Schlüssel, wenn Leistungs-/Belegdatum und Zahlungsdatum in verschiedenen Quartalen oder Jahren liegen (\"Meldeperiode weicht ab\"), und bei einem Fremdwährungsbeleg, dessen Kurs mehr als 5 % vom Median der nächsten Belege desselben Lieferanten abweicht (\"Kurs auffällig\"). Dazu warnt er, wenn ein PDF-Beleg Reverse-Charge bzw. § 13b nennt, die Buchung aber vat 0_none trägt (\"Beleg nennt Reverse-Charge\"; höchstens 5 PDF-Abrufe je Aufruf; Ausnahme: der Beleg ist schon auf einem Kreditor gebucht und 0_none ist die zugehörige Zahlung). Ein Lieferantenland-Check fehlt bewusst: die API liefert kein Land, Anschriften aus dem PDF-Text zu lesen ist zu unzuverlässig. Für die Warnungen liest der Konnektor die Belege (höchstens 24 Abrufe je Aufruf); ohne Beleg an der Buchung, bei Abruffehlern oder mit weniger als 3 Vergleichsbelegen gibt es keine Warnung.",
    ],
  },
  {
    id: "zahlung_buchen",
    titel: "Vorab-Prüfung vor jeder Zahlungsbuchung (Schutz vor Doppelbuchung)",
    quelle: "Übergabe des Teams (10.10.2026), Teil 2, Abschnitt 6.1: am System beobachtet, Beispieldaten. Kein BHB-Artikel, keine Steuerberatung",
    regeln: [
      "Eine Anfrage wie „die Zahlung buchen“ kann zwei gegenläufige Umsätze derselben Gegenpartei am selben Tag meinen (Eingang und Ausgang zwischen verbundenen Unternehmen). Erst alle Umsätze der Gegenpartei am Datum listen, dann entscheiden.",
      "Buchungsstatus je Umsatz zuerst klären, nie buchen, bevor er bekannt ist. BHB hat kein Buchungs-Flag am Umsatz; der Konnektor liefert posting_status {booked, posting_ids, splits, fixed} aus den Buchungen. booked null heißt unbekannt (Abfrage abgebrochen): dann Zeitraum verkleinern, nicht annehmen, dass der Umsatz offen ist.",
      "Zuordnungen sind Tatsachen, vermutete Zuordnungen werden nicht gebucht: get_transaction_receipts je Umsatz lesen. Bei Behördenzahlungen Konto und Steuerschlüssel nicht raten, nachfragen.",
      "Belegtext lesen: check_receipt_fields meldet Auffälligkeiten bei Pflichtangaben (z. B. USt-IdNr. „folgt“, Rechenprobe). Auffälligkeiten zuerst dem Nutzer nennen. Nur eine Heuristik, nie eine Freigabe.",
      "Je Bankumsatz ein eigener Aufruf, je Beleg ein Split. Die Summe der Splits ist der Bankbetrag.",
      "Danach prüfen: Kontenblatt des Erlös-/Aufwandskontos und des Steuerkontos (Netto, Steuer, Brutto, Rundung bis 0,01 €), Belegzuordnung vorhanden, keine zweite Buchung zum Umsatz.",
    ],
    ablauf: [
      "1. list_transactions mit date_from/date_to und query (Gegenpartei), with_posting_status: true; offene Umsätze eines Tages mit booked: false.",
      "2. get_transaction_receipts je Umsatz, get_receipt (extract_text: true) oder check_receipt_fields je Beleg.",
      "3. Mehrere Rechnungsnummern aus dem Auftrag in einem Zug: list_receipts mit invoicenumbers (Richtung both).",
      "4. add_transaction_postings (zuerst dry_run für die lokalen Prüfungen; er beweist nichts über BHB), danach list_postings mit transaction_id_by_customer und dem Zahlungstag gegen die Sollwerte prüfen.",
    ],
    achtung: [
      "10-Tage-Regel bei EÜR zum Jahreswechsel (§ 11 Abs. 1 Satz 2 und Abs. 2 Satz 2 EStG): Regelmäßig wiederkehrende Einnahmen und Ausgaben (z. B. Miete, Versicherungsbeitrag, USt-Vorauszahlung), die kurz vor oder nach dem Jahreswechsel fließen, gehören in das Jahr, zu dem sie wirtschaftlich gehören. Kurze Zeit sind bis zu zehn Tage (22.12. bis 10.01.), und die Zahlung muss in diesem Fenster nicht nur geflossen, sondern auch fällig geworden sein (BFH 16.02.2022, X R 2/21). Der 10.01. bleibt die Grenze, auch wenn er auf ein Wochenende fällt (BFH 27.06.2018, X R 44/16). Folgerung: Eine wegen Dauerfristverlängerung erst am 10.02. fällige USt-Vorauszahlung zählt im Zahlungsjahr. Für Bilanzierer gilt die Regel nicht. Der Konnektor und get_tax_position rechnen sie nicht; betroffene Zahlungen nennen und die Zuordnung mit dem Nutzer oder Steuerberater klären.",
      "Ist-Versteuerung: das Quartal richtet sich nach dem Zahlungsdatum. Vorjahresrechnungen, die im Folgejahr bezahlt werden, gehören ins Zahlungsjahr.",
      "Der Zahlungsstand im Zweitsystem (z. B. Lexware) kann vom Stand in BHB abweichen: Vorjahresanteile getrennt halten, was dort schon gemeldet ist, fließt nicht in eine neue Voranmeldung.",
      "Barzahlungen über 10.000 €: Ab 10.07.2027 verbietet die EU-Geldwäscheverordnung (EU) 2024/1624, Art. 80, Barzahlungen über diesem Betrag, auch aufgeteilt in zusammenhängende Teilzahlungen. Das Jahressteuergesetz 2026 (verkündet am 22.12.2026, BGBl. 2026 I Nr. 408) versagt für solche Zahlungen nach dem 09.07.2027 den Abzug als Betriebsausgabe (§ 4 Abs. 5 Satz 1 Nr. 14 EStG neu). Große Kassenausgaben vor dem Buchen mit dem Nutzer klären.",
    ],
    konnektor: [
      "get_transaction liefert posting_status immer mit; list_transactions mit with_posting_status oder booked. list_postings filtert mit transaction_id_by_customer/receipt_id_by_customer (Sweep des Datumsfensters, Fenster eng halten). Gemischte Vorzeichen bei Rechnung plus Korrektur: Thema gutschrift_verrechnen.",
    ],
  },
  {
    id: "gegenertrag_interimskonto",
    titel: "Aufwand mit Vorsteuer und Gegenertrag ohne Vorsteuer (Kostenübernahme durch Dritte, z. B. Forderungskauf), über das Interimskonto",
    quelle: "Übergabe des Teams (10.10.2026): Arbeitssitzung Forderungskauf + Anwaltskosten, am System beobachtet, Beispieldaten. Kein BHB-Artikel, keine Steuerberatung",
    regeln: [
      "Eine freie Buchung Aufwand an Ertrag mit 19_pre lehnt BHB ab (Fehler 31, 'no vat possible for specified combination'): das Aufwandskonto verlangt Vorsteuer, das Ertragskonto auf der Gegenseite verträgt keine. Weg: je Rechnung zwei freie Buchungen mit gleichem Datum und gleichem Bruttobetrag über das Interimskonto (SKR03 1590).",
      "Buchung 1: Soll Aufwand (z. B. 4950) an Haben 1590, vat 19_pre. Im Kontenblatt: Steuerschlüssel 401, Aufwand netto, Vorsteuer auf 1576. Buchung 2: Soll 1590 an Haben Ertrag (z. B. 2700), vat 0_none, Schlüssel 0.",
      "Beleg nur an Buchung 1 hängen (assign_receipt_to_free_posting). Die Rechnung bleibt so mit der Zahlung des Dritten verknüpfbar, Buchung 2 trägt keinen Beleg.",
      "Prüfen paarweise, nicht über den Saldo: 1590 kann einen unabhängigen Saldo aus anderen Vorgängen haben. Je Rechnung muss auf dem Aufwandskonto eine Soll-Zeile und auf dem Ertragskonto eine Haben-Zeile mit identischem Bruttobetrag und Datum stehen; beide Kontenblätter gegeneinander abgleichen (Anzahl und Beträge).",
      "Freie Buchungs-IDs sind nicht lückenlos und nie zu berechnen. Die ID immer aus der Antwort von add_free_postings lesen. Ein Posten je Aufruf; parallele Aufrufe liefern kollisionsfreie IDs in Antwortreihenfolge. Bei gleichen Beträgen und Daten die Reihenfolge der Antworten festhalten.",
      "Zahlt ein Dritter (nicht das eigene Konto): VOR dem Buchen nach dem Zahlungsdatum fragen. Bei Ist-Versteuerung zählt der Zahlungszeitpunkt; ein Rechnungsdatum nahe am Quartalsende kann die Vorsteuer ins falsche Quartal legen. Ohne Zahlungsdatum mit Rechnungsdatum buchen und das am Beleg vermerken: add_comment mit comment_text 'Datum = Rechnungsdatum, Zahlungsdatum Dritter unbekannt'.",
    ],
    ablauf: [
      "1. Vor dem Buchen bündeln und beim Nutzer klären: privat oder betrieblich (Kaufpreis), Buchungsdatum bei Drittzahlung, Beleg-Verknüpfung. Texte festlegen (Thema buchungstexte).",
      "2. Belegfamilie vollständig paaren (pair_receipt_family mit den Beleg-IDs: gruppiert nach einer gemeinsamen Nummer im Belegtext und listet Lücken; Belege ohne Treffer beim Nutzer erfragen), dann buchen. Paarung Beleg und Zahlung nie per Betrag raten: erst get_receipt_transactions; Betragsmatch nur als Fallback und als 'wahrscheinlich' melden.",
      "3. Je Kanzleirechnung zwei add_free_postings-Aufrufe (Beispiel Buchung 1): {\"free_postings\":[{\"date\":\"2026-05-01\",\"postingtext\":\"Kanzlei Muster Anwaltskosten Prozessfinanzierung\",\"amount\":\"388.12\",\"postingaccount_debit\":4950,\"postingaccount_credit\":1590,\"vat\":\"19_pre\"}]}; Buchung 2 mit Soll 1590, Haben 2700, vat 0_none, Text 'Kanzlei Muster Kostenübernahme Kaufpartner'. Erst einen Fall komplett buchen und im Kontenblatt prüfen, dann den Rest.",
      "4. Zahlung des Käufers (hier privat behandelt): add_transaction_postings, ein Split, Konto 1890, vat 0_none, Beleg am Split, Betrag = Kaufpreis der Abrechnung (nicht der Nennwert). BHB hängt bei Transaktionsbuchungen den Zahler an den Text an. Prüfen: Kontenblatt 1890.",
      "5. Rechenprobe der Abrechnung: Kaufpreis = Nennwert − Provision netto − USt auf Provision (Beispiel 100,00 − 16,81 − 3,19 = 80,00). Kaufpreis gegen die eingegangene Zahlung stellen, Abweichung melden.",
    ],
    achtung: [
      "Wessen USt steht auf der Abrechnung? In der Beobachtung ist der Käufer Leistungserbringer und der Mandant Leistungsempfänger; die USt bezieht sich auf die Provision des Käufers. Fachlich wahrscheinlich: der Mandant führt sie nicht ab, Vorsteuer entsteht nur bei unternehmerischer Behandlung, bei privater Behandlung (1890, 0_none) gibt es keine. Der Titel 'Gutschrift' ändert das nicht. Keine Steuerberatung, verbindlich ist das Finanzamt.",
      "Risiko einmal VOR dem Buchen nennen, nicht entscheiden, nicht bei jedem Fall wiederholen: Gehen die Anspruchsgründe an eine geschäftliche Adresse, spricht das eher für betriebliche Betroffenheit. Mischbehandlung (Kaufpreis privat, Kanzleikosten betrieblich) und viele Wiederholungen erhöhen das Gewerblichkeitsrisiko (§ 15 EStG). Die Entscheidung des Mandanten als Notiz festhalten.",
      "Nicht verifiziert: ob der Käufer die Kanzlei direkt zahlt (nur aus der Aktennotiz eines Schwesterunternehmens, am Beleg nicht belegt); steuerliche Würdigung (privat/betrieblich, Gewerblichkeit).",
    ],
    konnektor: [
      "add_free_postings, assign_receipt_to_free_posting, add_transaction_postings, get_receipt_transactions, get_account_ledger (Pflicht: postingaccount_number, date_from, date_to), add_comment.",
    ],
  },
  {
    id: "buchungstexte",
    titel: "Buchungstexte: konstant je Fallart, ohne Rechnungsnummer (Buchungsvorschläge in BHB)",
    quelle: "Übergabe des Teams (10.10.2026): Beobachtung des Mandanten, die Aufblähung der Vorschläge selbst wurde in der Oberfläche nicht geprüft",
    regeln: [
      "Nach Beobachtung des Mandanten wird jeder unterschiedliche Buchungstext in BHB zu einem dauerhaften Buchungsvorschlag. Texte mit Rechnungsnummer erzeugen pro Fall einen eigenen Vorschlag, obwohl die Nummer nur einmal vorkommt.",
      "1. Konstanter Text je Fallart, ohne Rechnungs-, Beleg-, Aktenzeichen- oder Datumsanteile. Gut: 'Kaufpartner Forderungskaufpreis Art. 82 DSGVO'. Schlecht: 'Kaufpartner 2026-12345 Forderungskaufpreis Art. 82 DSGVO (privat)'.",
      "2. Die Nummer steckt im angehängten Beleg, nicht im Text. 3. Zusätze wie '(privat)' weglassen, wenn das Konto die Information trägt (1890).",
      "4. Bei Transaktionsbuchungen hängt BHB den Gegenpartner automatisch an ('... - <Gegenpartner>'), bei freien Buchungen nicht: dort den Partnernamen in den konstanten Text aufnehmen.",
      "Texte vor dem ersten Buchen festlegen. Ein gebuchter Text lässt sich vermutlich nicht ändern (nicht geprüft); Korrektur hieße cancel_posting (erst Vorschau, dann Freigabe) und Neubuchung.",
    ],
    achtung: [
      "Die Buchungstools warnen (warnings, auch bei dry_run), wenn ein Text Rechnungsnummer, Datum oder Klammerzusatz enthält, und schlagen einen bereinigten Text vor. Der Text wird nie automatisch geändert.",
      "Altbuchungen mit langen Texten: keinen Massenlauf. Betroffene Buchungen auflisten, je Fall einen Vorschlag machen, Freigabe einzeln.",
    ],
    konnektor: ["add_free_postings, add_transaction_postings, add_receipt_postings (dry_run: true zeigt die Warnung ohne Buchung), cancel_posting."],
  },
  {
    id: "paypal_cashback",
    titel: "Cashback der PayPal Business Debit Mastercard (Zahlungsart \"Cash Back Bonus\")",
    quelle:
      "Übergabe des Teams (10.10.2026): Zahlungen am PayPal-Konto beobachtet, § 17 UStG auf gesetze-im-internet.de, Payback-Linie (BFH V R 42/17), " +
      "PayPal-Kartenbedingungen vom 24.10.2024. Kein BHB-Artikel, kein BMF-Schreiben und kein Urteil zu genau diesem Fall, keine Steuerberatung. " +
      "Quellen und offene Punkte: docs/rechtsgrundlagen-paypal-cashback.md",
    regeln: [
      "Erkennen: eigene Zahlung auf dem PayPal-Konto mit to_from 'PayPal Inc Debit Card', type 'Cash Back Bonus', positivem Betrag (Cent-Beträge) und der PayPal-Transaktions-ID als purpose. Die Liste (list_transactions) liefert type nicht, nur get_transaction: list_transactions schlägt positive Zahlungen von 'PayPal Inc Debit Card' deshalb einzeln nach (höchstens 25 je Aufruf, Rest als unconfirmed_ids) und meldet bestätigte als booking_hints (kind paypal_cashback). Suchen mit query 'PayPal Inc Debit Card', nicht 'Cash Back'.",
      "Umsatzsteuer: nicht steuerbar, vat 0_none. PayPal zahlt das Cashback für die Kartennutzung, der Karteninhaber erbringt dafür keine Leistung (kein Leistungsaustausch). Keine Entgeltminderung des Einkaufs nach § 17 Abs. 1 UStG: der Händler gewährt nichts, PayPal steht nicht in der Lieferkette. Die Vorsteuer der Einkäufe bleibt unverändert.",
      "Abgrenzung Payback: dort finanziert der Partnerhändler die Punkte, deshalb sieht die Finanzverwaltung beim Einlösen eine Entgeltminderung beim Händler, und ein unternehmerischer Kunde berichtigt seine Vorsteuer (BFH V R 42/17, § 17 Abs. 1 S. 2 UStG). Beim Karten-Cashback zahlt kein Händler.",
      "Selbst wenn man das Cashback als Preisnachlass auf PayPals eigene Zahlungsdienste sähe: die sind steuerfrei (§ 4 Nr. 8 UStG), es gab keine Vorsteuer, also nichts zu berichtigen. Das Ergebnis 0_none hängt nicht an der Begründung.",
      "Ertragsteuer: Betriebseinnahme. EÜR bei Gutschrift auf dem PayPal-Konto (§ 11 EStG), also am Buchungsdatum der Zahlung. Bilanzierer: Cashback für Dezember-Zahlungen, das erst im Januar kommt, ist streng genommen eine Forderung zum 31.12.; bei 0,5 % meist unwesentlich, mit dem Steuerberater klären.",
      "Getrennt als Ertrag buchen (Bruttoprinzip), nicht gegen das Aufwandskonto des Einkaufs verrechnen: das verzerrt die Aufwandskonten und sieht aus wie eine Entgeltminderung, also wie der Fall mit Vorsteuerkorrektur.",
    ],
    buchungen: [
      "Konto: Sonstige Erträge 2700 | 4830, vat 0_none, kein Beleg (Nachweis ist die Zahlung im PayPal-Konto). Buchungstext konstant 'PayPal Business Debit Cashback'; BHB hängt den Gegenpartner selbst an (Thema buchungstexte).",
      "Beispiel (Beispiel des Konnektors): {\"transactions\":[{\"transaction_id_by_customer\":1001,\"splits\":[{\"amount\":\"1.23\",\"postingaccount\":2700,\"postingtext\":\"PayPal Business Debit Cashback\",\"vat\":\"0_none\"}]}]} an add_transaction_postings.",
      "Mehrere Cashbacks: ein Eintrag je Zahlung in einem Aufruf (transactions[]), erst einen buchen und im Kontenblatt prüfen, dann den Rest.",
    ],
    ablauf: [
      "1. list_transactions mit query 'PayPal Inc Debit Card' und Datumsfenster (oder account = PayPal-Konto) - booking_hints nennt die bestätigten IDs; unconfirmed_ids mit get_transaction nachsehen.",
      "2. Prüfen, ob schon gebucht (get_account_ledger auf 2700 | 4830, Pflicht: postingaccount_number, date_from, date_to).",
      "3. add_transaction_postings mit dry_run: true; die Antwort warnt, wenn bei einer Cashback-Zahlung Konto, vat oder Text abweichen. Dann ohne dry_run buchen.",
    ],
    achtung: [
      "Rechtslage nicht abschließend geklärt: kein BMF-Schreiben, kein BFH-Urteil zu Cashback des Kartenherausgebers. Die Einordnung folgt aus § 17 UStG und der Payback-Abgrenzung. Einmal vom Steuerberater bestätigen lassen; verbindlich sind Finanzamt oder Steuerberater.",
      "Satz und Takt laut PayPal-Bedingungen (24.10.2024): 0,5 % auf den Nettobetrag berechtigter Kartenzahlungen (abzüglich PayPal-Gebühren), wöchentliche Gutschrift, befristete Aktionen mit höherem Satz möglich. Vor einer Aussage an Kunden die aktuellen Bedingungen prüfen.",
      "Erkennung nur an type und to_from. Andere Cashback-Programme (Händler-Cashback, Cashback-Portale, Kreditkarten anderer Herausgeber) sind damit nicht abgedeckt: dort kann der Zahlende in der Lieferkette stehen und § 17 UStG greifen. Einzeln prüfen.",
      "Private Kartenzahlungen eines Einzelunternehmers: Cashback darauf ist nicht betrieblich veranlasst. Bei gemischter Nutzung den Nutzer fragen, nicht selbst aufteilen.",
    ],
    konnektor: [
      "list_transactions (query, booking_hints), get_transaction, add_transaction_postings (dry_run, Warnung bei abweichendem Konto/vat/Text), get_account_ledger.",
    ],
  },
  {
    id: "lieferantenportal_abgleich",
    titel: "Alle Belege eines wiederkehrenden Lieferanten prüfen und mit dessen Rechnungsportal abgleichen",
    quelle: "Übergabe des Teams (09.10.2026): Prüfsitzung zu einem Auslands-SaaS-Anbieter, Beispielwerte. Kein BHB-Artikel",
    regeln: [
      "Je Beleg prüfen: Steuerschlüssel (Auslandsbeleg ohne USt nicht 0_none, Thema reverse_charge_drittland), Betrag (Fremdwährung / Kurs = Euro-Betrag ±0,01 €), Kurs (Abweichung zum Median der Nachbarbelege höchstens etwa 5 %), Periode (Rechnungs- und Zahlungsdatum im selben Quartal/Jahr, sonst 'Meldeperiode weicht ab'), Zuordnung (Beleg an der Zahlung, keine Doppelbuchung), Steuer (1787 = 19 % vom Buchungsbetrag), Zahlungsart (Karte/Bank oder privat über 1890).",
      "Abweichungen nur melden, nicht stillschweigend angleichen (auch nicht zwischen einem Altsystem und BHB). Ein auffälliger Kurs kann ein echter Kartenumsatz mit Gebühren sein. BHB setzt für Fremdwährungsbelege automatisch den tagesaktuellen Umrechnungskurs (Thema fremdwaehrung); der Kurs lässt sich am Beleg manuell anpassen, etwa damit der Euro-Betrag zum tatsächlichen Kartenumsatz passt (Nutzerangabe 10.10.2026: so im geprüften Fall, sonst passt der Tageskurs meist direkt). Ein auffälliger Kurs heißt deshalb: manuell angepasst, oder Rechnung und Kartenumsatz weichen ab. Beides gegeneinander prüfen; stimmt der gebuchte Euro-Betrag mit dem Kartenumsatz überein, ist die Buchung richtig.",
      "Nummernlücken im Rechnungsnummernkreis des Lieferanten sind kein Beleg für fehlende Rechnungen (Nullrechnungen, Entwürfe, Gutschriften). Entscheidend sind Rechnungen mit Betrag und Abbuchungen.",
    ],
    ablauf: [
      "1. list_receipts mit counterparty (und limit) für den Lieferanten; search wird ignoriert und liefert alle Belege.",
      "2. Jeden Beleg mit get_receipt (extract_text: true) lesen: Datum, Leistungszeitraum, Betrag und Währung, Kurs, Hinweis, Empfänger-USt-IdNr.",
      "3. Buchungen auf dem Aufwandskonto per get_account_ledger (postingaccount_number, date_from, date_to); fields oder compact begrenzen die Antwort.",
      "4. Pro Beleg die Prüfpunkte der Regeln anwenden.",
      "5. Zahlungen des Zeitraums: list_transactions per Datumsfenster (date_from/date_to; Textfilter wie search oder counterparty greifen nicht, die Antwort enthält auch ungebuchte Umsätze). Abbuchungen ohne Beleg suchen.",
      "6. Rechnungsportal des Anbieters im Browser lesen (Verlauf nachladen, 'Mehr anzeigen', scrollen) und einordnen: (a) mit Betrag und gebucht, (b) mit Betrag, nicht in BHB, (c) 0,00, kein Beleg nötig, (d) überfällig/unbezahlt, (e) Vorjahr, im Vorjahr bezahlt, nicht im aktuellen Jahr buchen. PDF über 'Rechnung als PDF' laden, nie auf 'Rechnung bezahlen' klicken.",
      "7. Ergebnis als Tabelle: Beleg, Datum, Betrag, gebucht, Befund.",
    ],
    achtung: [
      "Der Portal-Link enthält oft einen Zugangsschlüssel: nicht in Dokumente, Commit-Nachrichten oder Logs übernehmen, den Nutzer darauf hinweisen.",
    ],
    konnektor: ["list_receipts, get_receipt, get_account_ledger, list_transactions."],
  },
  {
    id: "pfaendung_zahlung_buchen",
    titel: "Sammelzahlung aufgrund eines Pfändungs- und Überweisungsbeschlusses buchen",
    quelle: "Übergabe des Teams (09.10.2026): Muster aus einem Prüffall, Beispielwerte, SKR03, EÜR. Kein BHB-Artikel, keine Rechtsberatung",
    regeln: [
      "Ein add_transaction_postings-Aufruf mit mehreren Splits, die Summe der Splits entspricht dem Zahlungsbetrag. Hauptforderung je Lieferantenrechnung: ein Split je Rechnung auf deren Aufwandskonto mit 19_pre bzw. dem Beleg-Steuerschlüssel und receipt_id_by_customer des Belegs.",
      "Verzugszinsen: Zinsaufwand (SKR03 z. B. 2110), 0_none, nur soweit belegt. Inkasso-/Vollstreckungskosten: Rechts- und Beratungskosten (z. B. 4950), 0_none. Zuordnung und Abzugsfähigkeit nicht raten, den Nutzer fragen.",
      "Nachweisdokument (Beschluss, Mahnbescheid, Forderungsaufstellung) zu einer PDF zusammenfassen und mit assign_receipts_to_transactions der Zahlung zuordnen. Es erscheint danach als offener Posten, wenn sein Betrag nicht zur Zahlung passt: reiner Anzeigeeffekt.",
      "Teilzahlungen aus dem Vorjahr bleiben im Beleg offen (Kommentar mit Betrag, Datum und Verweis auf die Vorjahres-EÜR), nicht ins aktuelle Jahr buchen.",
      "add_comment: höchstens etwa 210 Zeichen (länger = HTTP 400), das Textfeld heißt comment_text.",
    ],
    achtung: ["Konten und steuerliche Behandlung von Zinsen und Kosten mit dem Steuerberater abstimmen."],
    konnektor: ["add_transaction_postings (dry_run: true zum Testen), assign_receipts_to_transactions, add_comment."],
  },
  {
    id: "fremdwaehrung",
    titel: "Belege und Zahlungen in Fremdwährung",
    quelle: "Wie erfasse ich Belege und Zahlungen in einer Fremdwährung? (11407902754333)",
    regeln: [
      "Gebucht wird immer in Euro. BuchhaltungsButler rechnet automatisch um (Tageskurs, Referenzkurse der EZB; Kurse an Zahlung und Beleg manuell änderbar; Kurs zum Rechnungs- bzw. Zahlungsdatum). Automatische Kurse: AUD, BGN, BRL, CAD, CHF, CNY, CZK, DKK, GBP, HKD, HUF, IDR, ILS, INR, ISK, JPY, KRW, MXN, MYR, NOK, NZD, PHP, PLN, RON, RUB, SEK, SGD, THB, TRY, USD, ZAR und weitere (u. a. historische).",
      "Zahlung mit Umrechnungszahlung des Instituts (z. B. PayPal, drei Zahlungen: Fremdwährungsabgang, 'From Euro', 'To U.S. Dollar'): die vom Institut umgerechnete Euro-Zahlung direkt als Aufwand buchen. Die beiden Fremdwährungszahlungen gegen ein Interimskonto/Geldtransit (1360) buchen. Die Differenz zum Tageskurs zum Monatsende bzw. Periodenabschluss im erweiterten Buchen als Aufwand/Ertrag aus Währungsumrechnung umbuchen.",
      "Zahlung ohne Umrechnungszahlung (z. B. Fremdwährungskonto): wird automatisch umgerechnet und direkt in Euro gebucht; Kursgewinne/-verluste zu Stichtagen über eine manuelle Zahlung. Ein Konto mit mehreren Währungen zeigt den Kontostand eventuell falsch (er kann nur eine Währung enthalten).",
      "Rechnung in Fremdwährung: Währung am Beleg wählen. Fehlt sie, den Betrag manuell in Euro umrechnen und mit Währung EUR erfassen. Ohne Debitoren/Kreditoren muss nicht umgerechnet werden: Beleg der Zahlung zuweisen und die Zahlung buchen.",
      "Sofortzahlung ohne Kreditor (EÜR): es zählt der tatsächlich abgebuchte Euro-Betrag, es entsteht keine Kursdifferenz. Die Abweichung vom amtlichen Kurs (Devisenkassamittelkurs, § 256a HGB; EZB-Referenzkurse oder Kurse eines Finanzdaten-Anbieters) akzeptiert das Finanzamt laut BuchhaltungsButler-Wiki bei Bagatellbeträgen meist; mit dem Steuerberater abstimmen (Wiki dollar-rechnungen-buchhaltung, kein Hilfeartikel).",
      "Kreditorische Variante (Bilanzierer): Eingang zum Kurs bei Erfassung, Zahlung zum Bankkurs, die Restdifferenz auf dem Kreditor über das Währungskonto ausgleichen: Gewinn als Ertrag (SKR03 2660 Erträge aus der Währungsumrechnung), Verlust als Aufwand (SKR03 2150). SKR04-Nummern per list_posting_accounts (search) nachschlagen.",
      "Die Währung muss am Beleg als ISO-Code erkennbar sein (USD statt 'Dollar'), sonst fehlt BHB die Währungsangabe; bei Zweifeln die Währung am Beleg prüfen.",
      "Kursdifferenzen auf Debitor/Kreditor: bei der Ausgleichsbuchung die Differenz als Split auf Aufwand bzw. Ertrag aus Wechselkursschwankungen buchen, damit das Personenkonto ausgeglichen ist.",
    ],
    buchungen: [
      "Beispiel Artikel (SKR03): Softwareabo 49,00 USD = 46,40 € laut Institut, 42,34 € laut BuchhaltungsButler. Euro-Zahlung 46,40 € auf 4964 Softwarekosten (19 % VSt); beide Fremdwährungszahlungen gegen 1360. Differenz 4,06 € (46,40 - 42,34): 2150 Aufwendungen aus der Währungsumrechnung (Soll) an 1360 (Haben).",
    ],
    konnektor: [
      "create_receipts: currency nimmt laut API nur USD, GBP und CHF an (sonst Betrag selbst in EUR umrechnen und EUR erfassen). upload_receipt: currency nur 'EUR'; die Fremdwährung wählt man dort am Beleg in der Oberfläche.",
      "create_transactions: currency mit den von der API unterstützten Währungen (u. a. USD, GBP, CHF, JPY, PLN, SEK, ...), Betrag in der Transaktionswährung.",
    ],
  },
  {
    id: "iab",
    titel: "Investitionsabzugsbetrag (§ 7g EStG)",
    quelle:
      "Investitionsabzugsbetrag (20068054846237). Am 14.11.2026 am amtlichen Text geprüft und ergänzt: § 7g, § 52 Abs. 16 EStG, §§ 233a, 238 AO, Art. 97 § 36 EGAO (gesetze-im-internet.de), " +
      "BMF 15.06.2022 (BStBl I S. 945, EStH 2025 Anhang 18). Vermerk mit Quellenprotokoll: docs/rechtsgrundlagen-iab-photovoltaik.md. Keine Steuerberatung.",
    regeln: [
      "Der IAB wirkt nur außerbilanziell in der Steuerbilanz/Steuererklärung; die Handelsbilanz bleibt unberührt (latente Steuern prüfen). Gebucht wird auf den Konten 9970 und 9971 'Investitionsabzugsbetrag § 7g Abs. 1 EStG (außerbilanziell)'.",
      "Voraussetzungen (§ 7g Abs. 1 EStG): Gewinnermittlung nach § 4 oder § 5 EStG (Bilanz oder EÜR), Gewinn des Betriebs im Abzugsjahr ohne IAB höchstens 200.000 €, künftige Anschaffung oder Herstellung eines abnutzbaren beweglichen Wirtschaftsguts des Anlagevermögens (neu oder gebraucht, auch geringwertige Wirtschaftsgüter; keine Software außer Trivialprogrammen, BMF 15.06.2022 Rn. 6 und 7). Das Wirtschaftsgut muss bis zum Ende des Wirtschaftsjahres nach der Anschaffung vermietet oder in einer inländischen Betriebsstätte zu mindestens 90 % betrieblich genutzt werden (Rn. 41; das Jahressteuergesetz 2026 erweitert das auf Betriebsstätten in EU und EWR, für alle noch offenen IAB und laufenden Nutzungszeiträume, verkündet am 22.12.2026, BGBl. 2026 I Nr. 408). Höhe: bis zu 50 % der voraussichtlichen Anschaffungskosten (netto bei Vorsteuerabzug, Kleinunternehmer brutto; § 9b Abs. 1 EStG); zusammen mit den noch offenen Abzügen der drei Vorjahre höchstens 200.000 € je Betrieb. Das entspricht einem Investitionsvolumen von 400.000 €.",
      "Die Gewinngrenze und der Höchstbetrag gelten je Betrieb, unabhängig von der Zahl der Beteiligten; gemessen wird der Gewinn dieses Betriebs, nicht das übrige Einkommen (§ 7g Abs. 1 Satz 2 Nr. 1 und Satz 4 EStG; BMF Rn. 10, 13 und 15). Begünstigt sind Einzelunternehmen, Personengesellschaften und Körperschaften (also auch GmbH und UG), auch in der Eröffnungsphase (Rn. 1 und 2); es muss kein Gewerbebetrieb sein. Der Abzug darf einen Verlust erzeugen oder erhöhen (§ 7g Abs. 1 Satz 3). Die geplante Investition muss nicht benannt und die Investitionsabsicht nicht nachgewiesen werden (Rn. 17); die Beträge werden elektronisch übermittelt (E-Bilanz, Anlage EÜR, bei Körperschaften Anlage GK).",
      "Bildung im Jahr 01: 9970 im Soll, 9971 im Haben in Höhe des IAB. Auflösung im Jahr der Anschaffung: 9973 (Soll) an 9972 (Haben) 'Auflösung Investitionsabzugsbetrag § 7g II EStG aus vorangeg. WJ, außerbilanziell' in gleicher Höhe.",
      "Im Jahr der Anschaffung können bis zu 50 % der Anschaffungskosten dem Gewinn hinzugerechnet werden, höchstens die noch offenen Abzugsbeträge; in gleicher Höhe können die Anschaffungskosten gewinnmindernd herabgesetzt werden, die Abschreibungsbasis sinkt entsprechend (§ 7g Abs. 2). Der IAB zieht Abschreibung zeitlich vor, er schafft keine zusätzliche (BMF Rn. 27): spätere Jahre haben weniger Abschreibung und damit mehr Gewinn.",
      "Sonderabschreibung (§ 7g Abs. 5 und 6 EStG, auch ohne IAB): im Jahr der Anschaffung und den vier folgenden Jahren neben der normalen Abschreibung bis zu insgesamt 40 % der Anschaffungskosten für Wirtschaftsgüter, die nach dem 31.12.2023 angeschafft oder hergestellt werden (§ 52 Abs. 16 Satz 6 EStG). Der BHB-Artikel nennt noch 20 % (Fassung für ältere Anschaffungen). Bedingung: Gewinngrenze im Jahr vor der Anschaffung eingehalten, Verbleib und Nutzung wie beim IAB.",
      "Wird nicht bis zum Ende des dritten Wirtschaftsjahres nach dem Abzug investiert, wird der Abzug im Abzugsjahr rückgängig gemacht, auch bei bestandskräftigem Bescheid; freiwillig schon früher möglich (§ 7g Abs. 3). Werden Verbleib und Nutzung nicht eingehalten, wird die Hinzurechnung samt Herabsetzung rückgängig gemacht (Abs. 4). Zinsen auf die Nachzahlung nach § 233a AO: 0,15 % je Monat, also 1,8 % im Jahr (§ 238 Abs. 1a AO, seit 01.01.2019), Zinslauf ab 15 Monaten nach Ablauf des Abzugsjahres, weil § 233a Abs. 2a AO hier nicht gilt (§ 7g Abs. 3 Satz 4 und Abs. 4 Satz 4 EStG); für die Abzugsjahre 2020 und 2021 beginnt er erst nach 21 Monaten, für 2022 nach 20, für 2023 nach 18 und für 2024 nach 17 Monaten (Art. 97 § 36 Abs. 3 Nr. 7 EGAO). Die früher genannten 6 % im Jahr sind überholt. Eine Strafe ist das nicht.",
      "Photovoltaikanlagen: Wer nur nach § 3 Nr. 72 EStG steuerfreie Einnahmen aus der Anlage hat, bekommt keinen IAB; im Betriebsvermögen eines anderen Betriebs bleibt er möglich (get_booking_guide photovoltaik).",
    ],
    buchungen: ["Beispiel Artikel: Firmenwagen 30.000 € netto in 2025 geplant, IAB 2024 = 15.000 €. Bildung: 9970 (Soll) an 9971 (Haben) 15.000 €. Auflösung 2025: 9973 (Soll) an 9972 (Haben) 15.000 €; Abschreibungsbasis 30.000 - 15.000 = 15.000 €."],
    achtung: [
      "Steuerliche Wirkung nur mit dem Steuerberater festlegen; der Artikel nennt die Kontonummern für SKR03, SKR04 per list_posting_accounts nachschlagen.",
      "Der IAB ist vor allem ein Liquiditäts- und Zinsvorteil; ob er Steuern spart, hängt von den Steuersätzen im Abzugsjahr und in den Folgejahren ab. Für Steuerpflichtige mit überwiegenden Einkünften aus Land- und Forstwirtschaft gelten andere Zinslaufbeginne (§ 233a Abs. 2 Satz 2 AO, Art. 97 § 36 Abs. 3 Nr. 8 EGAO); hier nicht ausgeführt.",
    ],
    konnektor: ["add_free_postings, vat 0_none."],
  },
  {
    id: "photovoltaik",
    titel: "Photovoltaikanlage: Steuerbefreiung (§ 3 Nr. 72 EStG), Investitionsabzugsbetrag und Nullsteuersatz (§ 12 Abs. 3 UStG)",
    quelle:
      "Übergabe des Teams (14.11.2026): § 3 Nr. 72, § 3c, § 7g, § 35a, § 52 Abs. 4 EStG, § 3 Nr. 32 GewStG, § 12 Abs. 3, § 27 Abs. 1 UStG auf gesetze-im-internet.de, " +
      "BMF 17.07.2023 (IV C 6 - S 2121/23/10001 :001), BMF 27.02.2023 (III C 2 - S 7220/22/10002 :010), UStAE 12.18 (Gesamtfassung Stand 13.11.2026), " +
      "BMF 15.06.2022 und BMF 09.11.2016 (EStH 2025 Anhänge 18 und 27b), R 4.2 Abs. 3, R 4.3 Abs. 4 EStR, H 7.4 EStH, BFH 15.10.2024 III B 24/24 (AdV), FG Münster 06.11.2024 7 K 105/24 E und 15.09.2026 13 K 794/25 E (Volltexte auf nrwe.justiz.nrw.de). " +
      "Vermerk mit Quellenprotokoll: docs/rechtsgrundlagen-iab-photovoltaik.md. Keine Steuerberatung.",
    regeln: [
      "Einkommensteuer (§ 3 Nr. 72 EStG): Einnahmen und Entnahmen aus dem Betrieb von Photovoltaikanlagen auf, an oder in Gebäuden (auch Nebengebäuden) sind steuerfrei, wenn die Bruttoleistung laut Marktstammdatenregister bis zu 30 kW (peak) je Wohn- oder Gewerbeeinheit und insgesamt höchstens 100 kW (peak) je Steuerpflichtigem oder Mitunternehmerschaft beträgt. Diese Fassung gilt für Anlagen, die nach dem 31.12.2024 angeschafft, in Betrieb genommen oder erweitert werden (§ 52 Abs. 4 Satz 29 EStG); für ältere Anlagen gelten die Grenzen der Vorfassung (BMF 17.07.2023 Rn. 3: 30 kW bei Einfamilienhaus oder Gebäude mit einer Gewerbeeinheit, sonst 15 kW je Einheit).",
      "Die Befreiung gilt für Einnahmen und Entnahmen nach dem 31.12.2021 (§ 52 Abs. 4 Satz 28 EStG), für natürliche Personen, Mitunternehmerschaften und Körperschaften (BMF Rn. 1) und unabhängig davon, wofür der Strom verwendet wird (Rn. 9). Freiflächenanlagen sind nie begünstigt (Rn. 6). Über insgesamt 100 kW (peak) entfällt die Befreiung ganz (Freigrenze, Rn. 17).",
      "Reiner Photovoltaik-Betrieb: Sind alle Einnahmen steuerfrei, ist kein Gewinn zu ermitteln (§ 3 Nr. 72 Satz 2 EStG). Betriebsausgaben in unmittelbarem wirtschaftlichem Zusammenhang mit der Anlage sind nicht abziehbar (§ 3c Abs. 1 EStG; BMF Rn. 21). Ein Investitionsabzugsbetrag ist für Wirtschaftsjahre, die nach dem 31.12.2021 enden, ausgeschlossen (Rn. 19).",
      "Betriebsausgaben und Zeitpunkt (offen): Ein Betriebsausgabenabzug in Veranlagungszeiträumen vor 2022 bleibt unberührt (BMF Rn. 21); die zeitliche Zuordnung richtet sich nach der Gewinnermittlung, bei EÜR nach dem Abfluss (Rn. 29). Ausgaben, die ab 2022 bezahlt werden, fallen danach unter § 3c, auch wenn sie ein früheres Jahr betreffen. Das FG Münster hat am 06.11.2024 (7 K 105/24 E) anders entschieden und solche Ausgaben zum Abzug zugelassen (Revision der Verwaltung, beim BFH anhängig als X R 30/24). Ein anderer Senat des FG Münster hat am 15.09.2026 (13 K 794/25 E, Revision zugelassen) die Klage abgewiesen: § 3c gilt, die Absetzung für Abnutzung ist keine solche nachlaufende Ausgabe, auf die tatsächliche Stromverwendung kommt es nicht an, eine verfassungswidrige Rückwirkung sah das Gericht nicht. Weitere beim BFH anhängige Verfahren (Liste des BFH, 30.11.2026): III R 35/24 (FG Nürnberg; Rechtsfrage wie X R 30/24: nur Befreiung von der Gewinnermittlungspflicht oder Gewinnermittlungsverbot?), X R 2/25 (Niedersächsisches FG; Rückzahlung überzahlter Einspeisevergütung aus Jahren vor 2022) und X R 17/25 (FG Düsseldorf; Rückwirkungsverbot). Ein Aktenzeichen der Revision gegen 13 K 794/25 E führt der BFH noch nicht. Bescheide ab 2022 mit dem Steuerberater prüfen, ob sie offen zu halten sind.",
      "Anlage im Betriebsvermögen eines anderen Betriebs, etwa auf dem Büro- oder Werkstattgebäude (BMF Rn. 24): Steuerfrei ist nur, was auf eingespeisten, entnommenen oder an Dritte verkauften Strom entfällt. Die Betriebsausgaben der Anlage bleiben abziehbar, soweit sie auf den eigenbetrieblich verbrauchten Strom entfallen; das Abzugsverbot des § 3c Abs. 1 EStG greift bis zur Höhe der steuerfreien Einnahmen und Entnahmen. Der Investitionsabzugsbetrag bleibt möglich und wird nicht nach § 3c gekürzt, die spätere Hinzurechnung ist nicht steuerfrei (Rn. 20 und 25). Verbraucht ein anderer Betrieb desselben Inhabers mehr als 50 % des Stroms, ist das ein gewichtiges Indiz für einen einheitlichen Betrieb (Rn. 26).",
      "Die Anlage ist ertragsteuerlich ein selbständiges bewegliches Wirtschaftsgut, auch dachintegriert (BMF 17.07.2023 Rn. 3; R 4.2 Abs. 3 Satz 4 EStR). Privat verbrauchter Strom ist nach der Verwaltung eine Sachentnahme des Stroms und keine private Nutzung der Anlage (R 4.3 Abs. 4 Satz 2 EStR; BMF 15.06.2022 Rn. 44). Ob hoher Eigenverbrauch den Investitionsabzugsbetrag trotzdem ausschließt, ist beim BFH anhängig (III R 39/25, Vorinstanz Hessisches FG 22.10.2025, 10 K 162/24; laut Liste anhängiger Verfahren des BFH am 30.11.2026 noch nicht entschieden).",
      "Altfälle: Einen Investitionsabzugsbetrag aus einem Wirtschaftsjahr bis 2021 für eine ab 2022 angeschaffte, steuerbefreite Anlage macht die Verwaltung im Abzugsjahr rückgängig (BMF 17.07.2023 Rn. 19). Der BFH hält das für ernstlich zweifelhaft und hat Aussetzung der Vollziehung gewährt (Beschluss vom 15.10.2024, III B 24/24, AdV). In der Hauptsache ist die Frage damit nicht entschieden.",
      "Umsatzsteuer (§ 12 Abs. 3 UStG, seit 01.01.2023): 0 % auf die Lieferung von Solarmodulen, wesentlichen Komponenten und Speichern an den Betreiber der Anlage, außerdem auf Einfuhr, innergemeinschaftlichen Erwerb und Installation, wenn die Anlage auf oder in der Nähe von Privatwohnungen, Wohnungen oder öffentlichen und anderen Gebäuden für dem Gemeinwohl dienende Tätigkeiten installiert wird. Bis 30 kW (peak) laut Marktstammdatenregister gilt die Gebäudevoraussetzung als erfüllt; die Vereinfachung ersetzt nicht die Betreibereigenschaft (UStAE 12.18 Abs. 5). Über 30 kW (peak) kommt es auf das Gebäude an: Bei gemischter Nutzung ist es grundsätzlich begünstigt, außer der begünstigte Teil hat keinen eigenen Zweck (Hausmeisterwohnung) oder liegt unter 10 % der Nutzfläche (Abs. 4).",
      "Den Nachweis führt der Lieferer; es genügt die Erklärung des Erwerbers, Betreiber zu sein und dass das Gebäude begünstigt ist oder die Leistung 30 kW (peak) nicht übersteigt, auch über die AGB (UStAE 12.18 Abs. 6). Begünstigt sind auch einzeln oder nachträglich gelieferte wesentliche Komponenten (Wechselrichter, Dachhalterung, Energiemanagement-System, Solarkabel) und Speicher (Abs. 8). Nicht begünstigt sind Zubehör wie Schrauben und Kabel aus dem Baumarkt sowie Wallbox und Wärmepumpe, außer als Teil einer einheitlichen Paketlieferung (Abs. 9 und 1). Die Vermietung einer Anlage unterliegt dem Regelsteuersatz; Mietkauf und Leasing können je nach Vertrag eine Lieferung sein (Abs. 1 Satz 8 bis 10). Lieferungen an Zwischenhändler bleiben bei 19 % (Abs. 2).",
      "Zeitlich zählt, wann die Leistung ausgeführt wird, nicht Bestellung oder Anzahlung (§ 27 Abs. 1 UStG; BMF 27.02.2023: Umsätze, die nach dem 31.12.2022 bewirkt werden). Die Steuer auf eine zuvor berechnete Anzahlung wird im Voranmeldungszeitraum der Leistung berichtigt (§ 27 Abs. 1 Satz 3 UStG).",
      "Vorsteuer und Eigenverbrauch: Beim Erwerb zu 0 % fällt keine Vorsteuer an, der privat verbrauchte Strom ist dann keine unentgeltliche Wertabgabe (BMF 27.02.2023 Rn. 6). Bei Altanlagen mit Vorsteuerabzug bleibt die Wertabgabe steuerpflichtig (Rn. 4). Die Entnahme der ganzen Altanlage zu 0 % setzt voraus, dass künftig voraussichtlich mehr als 90 % des Stroms nichtunternehmerisch verwendet werden (Rn. 5 und 7; UStAE 3.2 Abs. 3).",
      "Gewerbesteuer: Befreit sind Betreiber, deren Tätigkeit sich ausschließlich auf die Erzeugung und Vermarktung von Strom aus einer Solaranlage auf, an oder in einem Gebäude bis 30 kW installierter Leistung beschränkt (§ 3 Nr. 32 GewStG).",
      "Privathaushalt (keine Buchhaltung): Für die Montage einer nach § 3 Nr. 72 EStG begünstigten Anlage auf dem selbst bewohnten Gebäude kann die Steuerermäßigung für Handwerkerleistungen gewährt werden (BMF 17.07.2023 Rn. 28): 20 % der Arbeitskosten, höchstens 1.200 € im Jahr, nur mit Rechnung und Zahlung auf das Konto des Handwerkers (nicht bar), nicht für öffentlich geförderte Maßnahmen und nicht für Neubaumaßnahmen bis zur Fertigstellung, also bis die wesentlichen Bauarbeiten abgeschlossen sind und der Bezug zumutbar ist (H 7.4 EStH; § 35a Abs. 3 und 5 EStG; BMF 09.11.2016 Rn. 21 und 50).",
    ],
    buchungen: [
      "Eingangsrechnung über eine begünstigte Anlage zu 0 % Umsatzsteuer: Es gibt keinen Vorsteuerbetrag, daher vat 0_none (Ableitung des Konnektors, nicht am Livekonto geprüft). Aktivierung auf einem Anlagenkonto (per list_posting_accounts suchen), Erfassung in der Anlagenverwaltung nur in der Oberfläche.",
    ],
    achtung: [
      "Gestaltungen aus Podcasts (Ehegatte betreibt die Anlage und verkauft den Strom an den Betrieb, Übertragung auf Kinder oder eine GmbH, Investitionsabzugsbetrag gegen eine Abfindung) sind kein Buchungsfall, sondern Steuerberatung. Belegte Bausteine (Vermerk, Abschnitt 11): Ehegatten können je eine eigene befreite Anlage betreiben (BMF 17.07.2023 Rn. 1), Entgelte für Stromlieferungen an Dritte sind befreit (Rn. 9), Verträge unter Angehörigen müssen fremdüblich vereinbart und durchgeführt werden (H 4.8 EStH), unangemessene Gestaltungen erfasst § 42 AO. Für eine nach § 3 Nr. 72 befreite Anlage gibt es keinen Investitionsabzugsbetrag (Rn. 19); das Abfindungsmodell trägt dort nicht. Die Fünftelregelung wendet der Arbeitgeber seit 01.01.2025 nicht mehr an, sie kommt nur über die Veranlagung.",
      "Weist eine Rechnung über eine begünstigte Lieferung trotzdem 19 % aus, vor dem Buchen der Vorsteuer klären lassen (unrichtiger Steuerausweis nach § 14c UStG; für diesen Fall hier nicht geprüft).",
      "Wer selbst Anlagen liefert: Umsätze und Anzahlungen zum Steuersatz von 0 % gehören amtlich in Kz 87 (Zeile 15), innergemeinschaftliche Erwerbe zu 0 % in Kz 90 (Vordruck und Anleitung 2026, BMF 29.12.2025). Die API kennt keinen eigenen Steuerschlüssel für 0 % (nur 0_none, 7_vat, 19_vat und die Codes mit Vorsteuer oder § 13b); der Kontenrahmen hat 8290 Umsätze / Erlöse 0% und 1714 Erhaltene Anzahlungen 0% USt. BHBs Hilfeartikel zur Zuordnung nennt für Kz 87 kein Konto. Ob eine Buchung auf 8290 in Kz 87 erscheint, vor der ersten Voranmeldung in der USt-VA-Vorschau prüfen.",
      "Rechtsstand 14.11.2026. Das BMF-Schreiben vom 17.07.2023 ist älter als die Anhebung auf 30 kW (peak) je Einheit; seine Tabelle gilt für Anlagen bis 31.12.2024.",
    ],
    konnektor: [
      "Eingangsrechnung zu 0 %: add_receipt_postings oder add_transaction_postings mit vat 0_none. Anlage erfassen: get_booking_guide anlagen_browser. Investitionsabzugsbetrag: get_booking_guide iab.",
    ],
  },
  {
    id: "erste_schritte",
    titel: "Erste Schritte: Bilanzierer oder EÜR, wo wird gebucht",
    quelle: "Erste Schritte mit BuchhaltungsButler (11419668183709)",
    regeln: [
      "Die Ersteinrichtung fragt: Bilanzierer oder Einnahmenüberschussrechner, Kontenrahmen, Länge der Sachkonten, Soll- oder Ist-Versteuerer, Buchungskontonummer der Bankkonten. Nachträglich NICHT änderbar sind nur Kontenrahmen und Länge der Sachkonten; im Zweifel den Steuerberater oder den Support fragen.",
      "Ein Testaccount lässt sich nicht zurücksetzen: für den produktiven Start einen neuen Account registrieren.",
      "Reihenfolge nach der Einrichtung: Bankkonten verknüpfen (Zahlungen werden automatisch importiert), erste Belege hochladen, als Bilanzierer Debitoren/Kreditoren aktivieren und bestehende importieren.",
      "Bilanzierer buchen Aufwand und Erlös am Beleg (kreditorisch/debitorisch) und auf dem Bankkonto üblicherweise den Ausgleich des Debitors/Kreditors. EÜR-Rechner buchen Aufwand und Erlös nicht am Beleg, sondern bei den Zahlungen.",
      "Vier Szenarien bei einer Zahlung: (1) Beleg automatisch zugewiesen, Buchungsvorschlag unbestätigt; (2) Zuweisung und Vorschlag bestätigt, Vorgang abgeschlossen; (3) kein Beleg, aber ein Buchungsvorschlag; (4) weder Beleg noch Vorschlag.",
      "Kontieren geht ohne Kontenrahmen-Kenntnis über ein Stichwort im Buchungstext (z. B. 'Taxi', 'Bahn', 'Kopierpapier'): passende Konten werden vorgeschlagen.",
      "Buchungen ohne Zahlung und ohne Beleg (Rückstellungen, Rechnungsabgrenzungen, Buchungen aus der Lohnbuchhaltung) laufen im erweiterten Buchen.",
    ],
    konnektor: [
      "Bilanzierer: add_receipt_postings (creditor/debtor) für den Beleg, dann den Ausgleich per add_transaction_postings oder confirm_payment. EÜR: nur add_transaction_postings an der Zahlung.",
      "Stichwortsuche nach dem Konto: list_posting_accounts mit search. Buchungen ohne Zahlung/Beleg: add_free_postings.",
    ],
  },
  {
    id: "wechsel_zu_bhb",
    titel: "Wechsel zu BuchhaltungsButler (Typen A bis E, Anfangsbestände, Lexware-Export)",
    quelle: "Wechsel zu BuchhaltungsButler (11421251511965); Wechsel von Lexware Office zu BuchhaltungsButler (32110192691357)",
    regeln: [
      "Nicht alle Altdaten importieren: ungefiltert kopierte 'Daten-Altlasten' führen zu einem chaotischen Start. Erst den Wechsel-Typ bestimmen.",
      "Typ A (Standard): Start zum neuen Wirtschaftsjahr, Vorjahr im Altsystem abgeschlossen. Keine Buchungen importieren, nur Stammdaten, Anfangsbestände setzen.",
      "Typ B (1:1-Übernahme): unterjähriger Wechsel, Buchungen bis zum Stichtag sind sauber. Journal (DATEV-Export oder CSV) ZUERST importieren, DANACH die Bank verbinden mit Startdatum = Tag nach dem Import (vermeidet Duplikate). Debitoren-/Kreditorennummern wie im Altsystem. Der Banksaldo muss dann mit dem Kontoauszug übereinstimmen.",
      "Typ C (Reparatur): Altdaten fehlerhaft. Keine Buchungen importieren, Bank verbinden mit weit zurückliegendem Abrufdatum, die Umsätze neu verbuchen, Anfangsbestand vor der ersten eingespielten Transaktion über 9000 setzen.",
      "Typ D (Vereinfacher): Wechsel von Bilanz/Debitoren zu EÜR ohne Personenkonten. Keine Buchungen importieren, Neustart auf Basis der Bankflüsse zum Stichtag, Anfangsbestand über 9000.",
      "Typ E (Digitalisierer): bisher Excel/Papier, kein DATEV-Export. Nur Kontakte importieren, Bank verbinden, Bank- und Kassenstand zum Stichtag als Anfangsbestand über 9000.",
      "Für alle: Unternehmensdaten vollständig pflegen (Basis für Rechnungen, USt-Voranmeldung und Belegerkennung), Kunden-/Lieferanten-/Artikellisten als CSV importieren, für jedes Bankkonto, jede Kasse und jedes PayPal-Konto ein Basiskonto anlegen (nur anlegen, noch nicht mit der Live-Bank verbinden).",
      "Anfangsbestände: Kontostand zum 31.12. des Vorjahres über das Konto 9000 (Saldenvorträge) gegen das Bankkonto. Finalisieren: offene Posten vor dem Wechsel manuell erfassen, Buchwerte des Anlagevermögens und Forderungen/Verbindlichkeiten mit der SuSa abgleichen.",
      "Go-Live-Check: Banksaldo = Online-Banking; eine Test-Rechnung an die Beleg-Mail kommt an; die erste Automatisierungsregel greift bei einer neuen Zahlung. Dazu Regeln für wiederkehrende Abbuchungen (Miete, Leasing, Telefon, Hosting) und die Beleg-E-Mail-Weiterleitung einrichten.",
      "Lexware Office: Export über Einstellungen, Export. (1) 'Belege/Belegbilder mit Buchungsvorschlag (DATEV-Format)' als ZIP herunterladen und NICHT entpacken (wird unverändert per Drag & Drop importiert). (2) 'DATEV-konforme Dateien + Belegbilder' für das Journal; fehlen Berater-/Mandantennummer, genügen fiktive Werte wie 1234. (3) Artikel: Menü Artikel, 'Alle Artikel exportieren (CSV)'. (4) Kontakte: 'Alle Kunden exportieren (CSV)', optional dasselbe im Lieferantenmanager.",
    ],
    achtung: [
      "Importe (Datenimport, DATEV-ZIP, CSV) und das Verbinden der Bank gibt es nur in der Oberfläche, nicht per API.",
    ],
    konnektor: [
      "Anfangsbestand eines Bankkontos per API: create_transactions (vorzeichenrichtiger Saldo, booking_date = letzter Tag des Vorjahres), danach add_transaction_postings gegen 9000 mit vat 0_none. EB-Werte von Sachkonten: add_free_postings gegen 9000.",
      "Stammdaten: create_contacts statt CSV-Kontaktimport.",
    ],
  },
  {
    id: "monatsabschluss",
    titel: "Buchhaltung am Monatsende fertigstellen",
    quelle: "Schritte, um die Buchhaltung am Monatsende fertigzustellen (11421107352989)",
    regeln: [
      "1. Duplikatsprüfung bei Eingangs- und Ausgangsbelegen (Filter 'Duplikatsverdacht'; nach Gegenpartei/Datum sortieren). Vor dem Löschen immer prüfen, ob es wirklich Duplikate sind.",
      "2. Ungebuchte Zahlungen prüfen: Filter 'ungebucht', Zeitraum eingrenzen, 'Alle Konten' einstellen (nicht nur ein Konto).",
      "3. Ungebuchte Belege prüfen (Bilanzierer): für einen korrekten Periodenabschluss ungebuchte Eingangsrechnungen kreditorisch als offene Verbindlichkeit einbuchen, ebenso Ausgangsrechnungen debitorisch.",
      "Ein Beleg gilt auch dann als 'gebucht', wenn die ihm zugeordnete Zahlung verbucht ist. Einzige Ausnahme: die Zahlung wurde ausschließlich gegen ein Debitoren-/Kreditorenkonto gebucht, dann bleibt der Beleg 'ungebucht'. Deshalb zeigt der Filter 'ungebuchte Belege' manchmal einen bekannten ungebuchten Beleg nicht an.",
      "4. Banksalden abstimmen ('Kontostand berechnen' oder SuSa unter Abschluss).",
      "5. Konten plausibilisieren (Abschluss, SuSa-Liste/Kontenblätter): Soll/Haben auf der richtigen Seite, Anzahl der Miet-/Telefonzahlungen = Anzahl der Perioden, konsistente Kontierung, verdächtige Buchungen mit/ohne USt/VSt. Wichtig: Geldtransit (1360 | 1460) und Interimskonto (1590 | 1370) müssen einen Nuller-Saldo haben.",
      "6. Buchungen festschreiben (Abschluss, zuerst den Zeitraum einstellen), erst danach die Umsatzsteuer-Voranmeldung.",
    ],
    konnektor: [
      "check_month_end prüft davon, was die API hergibt (Duplikate, Zahlungen/Belege ohne Buchung, nicht festgeschriebene Buchungen, Saldo Geldtransit/Interimskonto) und listet den Rest als nicht_pruefbar (Banksalden, Plausibilisierung, Festschreiben, USt-Voranmeldung). 'Gebucht' ist dort aus den Buchungen abgeleitet, eine Näherung.",
      "Plausibilisierung per create_report/get_report (sums) und get_account_ledger. Festschreiben und USt-Voranmeldung nur in der Oberfläche.",
    ],
  },
  {
    id: "automatisierungsregeln",
    titel: "Automatisierungsregeln (Wenn/Dann)",
    quelle: "Mit Automatisierungsregeln arbeiten (11421057914781)",
    regeln: [
      "Regeln werden in der Oberfläche unter Einstellungen, Automatisierungsregeln angelegt und greifen nur bei NEU importierten Belegen/Zahlungen, nicht auf bereits vorhandene. Regeln für Eingangsrechnungen brauchen aktive Kreditoren, für Ausgangsrechnungen aktive Debitoren.",
      "Wenn-Seite: Bereich Zahlung (Gegenpartei, Betrag, Verwendungszweck), Eingangsbeleg und Ausgangsrechnung (Gegenpartei, Rechnungsnummer, Betrag, Volltext). Operatoren: ist, ist nicht, enthält, enthält nicht; beim Betrag ist, ist nicht, größer als, kleiner als; beim Volltext enthält, enthält nicht. Beliebig viele Kriterien, UND-verknüpft.",
      "Dann-Seite: 'Beleglos markieren' (z. B. Miete, Kontoführungsgebühren); 'Kontieren auf' (Beleg oder Zahlung, bestätigt direkt, Schaltfläche schon grün); 'Buchungsvorschlag auf' (überschreibt den Vorschlag, muss noch bestätigt werden); 'Teilbuchungsvorschlag auf' (bis zu 10 Zeilen mit Konto, Text, USt, KSt, KSt 2; Aufteilung je Zeile als Festbetrag, Prozent oder Restbetrag); 'Kreditor zuweisen' und 'Debitor zuweisen' (z. B. Sammelkonto).",
      "Teilbuchungsvorschlag: reine Prozent-Aufteilungen müssen genau 100 % ergeben; mit einer Festbetragszeile ist zusätzlich eine Restbetragszeile nötig. Nur für Eingangsbelege und Ausgangsrechnungen, nicht für Zahlungen (setzt Kreditoren-/Debitorenbuchung voraus), nicht für Belege in Fremdwährung. Bestehende Buchungsreservierungen haben Vorrang vor Regelvorschlägen.",
      "Beispiele: Verwendungszweck enthält 'Miete' UND Gegenpartei ist 'Max Mustermann' dann kontiere auf 'Büromiete'; Gegenpartei 'PayPal (Europe) S.a.r.l.' dann kontiere auf Geldtransit; Gegenpartei 'GoCardless' dann beleglos; Betrag größer 1.000 € dann Buchungsvorschlag auf 'Durchlaufende Posten' mit Text 'zu prüfen'.",
      "Praxistipp: Das Layout der Ausgangsrechnungen um 'Codes' je Steuerfall erweitern und per Volltext-Regel nutzen, z. B. Volltext enthält 'DEnachFR' dann Debitor 'Debitorensammelkonto Frankreich' zuweisen und auf 'Erlöse OSS/FR' kontieren.",
    ],
    achtung: [
      "Ob Regeln auch bei per API angelegten Belegen/Zahlungen (create_receipts, create_transactions, upload_receipt) greifen, ist nicht dokumentiert (der Artikel sagt 'beim Import neuer Belege oder Zahlungen').",
    ],
    konnektor: [
      "Regeln lassen sich per API weder anlegen noch lesen: den Nutzer bitten, sie in der Oberfläche einzurichten.",
      "Mit create_invoice lässt sich der Code gleich in den Rechnungstext schreiben (Felder correspondence, final_provisions); er steht dann im PDF-Volltext, auf den die Regel reagiert.",
    ],
  },
  {
    id: "bedienung_shortcuts",
    titel: "Hacks, Filter, Sammelfunktion und Schnellfilter",
    quelle: "Hacks und Shortcuts mit BuchhaltungsButler (11420828181277); Schnellfilter - Vorlagen für Filter erstellen (21062365037981)",
    regeln: [
      "Belege per E-Mail: eigene Adresse eingang.<Name>@belege.buchhaltungsbutler.de, Weiterleitungsregeln im Postfach (oder Zapier) für bestimmte Absender. Dropbox-Synchronisation ist der beste Weg für viele Belege auf einmal.",
      "Fehlender Beleg an einer Zahlung: dort direkt 'Beleg hochladen'. Liegt der Beleg schon an einer anderen Zahlung, den Filter von 'unbezahlt' (Standard) auf 'alle' stellen.",
      "Die zwei wichtigsten Filter: 'Fehlender Beleg' (Zahlungen) und 'Ungebucht' (Zahlungen, bei Bilanzierern auch Belege). Zeigt eine Ansicht nicht das Erwartete, zuerst die Filter zurücksetzen.",
      "Sammelfunktion (unten bei Belegen und Zahlungen, 'Alle auswählen' wirkt auf alles Angezeigte, mit Filter/Volltextsuche kombinierbar). Belege: Bestätigen, Aufheben, Festschreiben, Aktualisieren, Kontieren, Überweisen, Löschen, Zuweisen (Debitor/Kreditor), Zuordnen (Eingangs-/Ausgangsbeleg). Zahlungen: Bestätigen, Aufheben, Festschreiben, Beleglos, Aktualisieren, Kontieren, Löschen.",
      "Ungenutzte Basiskonten ausblenden: Kontenverwaltung, Stift am Konto, 'In der Dropdownliste der Basiskonten ausblenden'.",
      "Schnellfilter: Filterprofile in Zahlungen, Belege und Erweitert ('Schnellfilter anlegen', 'Speichern & anwenden'). Sie gehören dem jeweiligen Nutzer und sind nicht für alle im Account sichtbar; anlegen kann sie jede Rolle mit Zugriff auf mindestens einen der drei Bereiche. Löschen muss bestätigt werden.",
    ],
    konnektor: [
      "Alles davon ist Oberfläche. Per API: manage_account mit is_disabled_in_select blendet ein Basiskonto aus; Beleg an eine Zahlung: upload_receipt (payment_reference für das automatische Matching) und assign_receipts_to_transactions.",
    ],
  },
  {
    id: "buchungsvormerkung_eur",
    titel: "Buchungsvormerkung für Einnahmen-Überschuss-Rechner",
    quelle: "Buchungsvormerkungen erfassen (für EÜR) (16331667205917)",
    regeln: [
      "EÜR-Rechner buchen nur Zahlungen. Bei einem unbezahlten Beleg lässt sich am Beleg eine Buchungsvormerkung erfassen: der Beleg selbst wird dabei nicht gebucht.",
      "Die Vormerkung wird automatisch als Buchungsvorschlag auf die Zahlung angewendet, sobald diese mit dem Beleg verknüpft wird, aber nur, wenn Zahlungs- und Rechnungsbetrag exakt übereinstimmen.",
      "Bestehende Buchungsreservierungen haben Vorrang vor Vorschlägen aus Automatisierungsregeln.",
    ],
    konnektor: [
      "Nicht dokumentiert, aber vorhanden: /postings-reservations/add, /get und /delete (die Spec v1.9.1 enthält nur ihre Antwortschemas PostingsReservations*, ohne Pfade). Felder laut Schema: receipt_id_by_customer, postingaccount, postingtext, vat_option, amount, cost_location, cost_location_two; Fehlertexte u. a. 'the total amount of all postings reservations does not match the receipt amount'.",
      "Getestet am 07.10.2026: Die Routen existieren (401 statt 404), liefern mit gültigen Zugangsdaten aber Fehler 4 'insufficient privileges', auch wenn alle dokumentierten Endpunkte für den Zugang funktionieren. Ohne Freischaltung durch BuchhaltungsButler kein Tool im Konnektor.",
      "Die Weboberfläche zeigt den Status als postingsReservationsStatus am Beleg; die API liefert ihn nicht. EÜR ohne Vormerkung: die Zahlung direkt buchen (add_transaction_postings), sobald sie da ist.",
    ],
  },
  {
    id: "ausgangsrechnung_kasse",
    titel: "Ausgangsrechnungen in der Kasse oder auf dem EÜR-Verrechnungskonto",
    quelle: "Ausgangsrechnungen in der Kasse verbuchen (11419453337373)",
    regeln: [
      "'Beleg erzeugt Zahlung' (bei Kasse oder EÜR-Verrechnungskonto aktivierbar) gilt nur für Eingangsbelege. Für Ausgangsrechnungen gibt es diese Logik nicht: die Zahlungseingänge müssen auf dem Basiskonto/in der Kasse manuell angelegt werden.",
      "Vorgehen: den Beleg in den Ordner 'Ausgangsrechnungen' hochladen, dann die Transaktion auf dem Konto manuell anlegen.",
      "Ausgangsrechnungen nie in den Eingangsbereich laden oder Eingangsrechnungen zuordnen.",
    ],
    konnektor: [
      "upload_receipt mit type 'invoice outbound', dann create_transactions auf dem Kassenkonto (account) und assign_receipts_to_transactions. receipt_creates_transaction bei create_account/manage_account wirkt nur für Eingangsbelege.",
    ],
  },
  {
    id: "anlagen_browser",
    titel: "Anlagevermögen per Browser in die Anlagenverwaltung übernehmen (kein API-Weg)",
    quelle: "Übergabe des Teams (eigene Erfahrung, kein BHB-Artikel): getestet mit Einzelunternehmen, EÜR, SKR03, Übernahme zum 01.01.; Hintergrund: Anlagenverwaltung (11473445146397)",
    regeln: [
      "Es gibt kein MCP-Tool dafür: die API kennt keine Anlagen. Der Weg läuft über die Weboberfläche https://app.buchhaltungsbutler.de/asset-management/ mit dem eingebauten Browser (Claude_Browser__*) oder Claude in Chrome. Der Nutzer ist eingeloggt, richtiger Mandant aktiv; keine Zugangsdaten eingeben.",
      "Pro Anlagegut aus dem Anlagenverzeichnis des Vorjahres nötig: Anschaffungsdatum, Anschaffungskosten (AK), Nutzungsdauer (ND), Restbuchwert zum 31.12.",
      "Übernahmedatum = 01.01. des Jahres, ab dem BHB buchen soll. Übernahmebetrag = Restbuchwert zum 31.12. des Vorjahres (netto).",
      "Abschreibungsdauer = volle Nutzungsdauer in Monaten ab Anschaffungsdatum, NICHT die Restmonate; BHB rechnet die Restmonate selbst. AfA läuft monatlich automatisch ab dem Übernahmedatum. Plausibilität: Übernahmewert / Restmonate = AfA pro Monat.",
      "Der Haken 'mit 1,00 € Erinnerungswert im Anlagevermögen behalten' ist vorbelegt und bleibt so. Endet die Laufzeit schon vor dem Übernahmedatum, legt BHB das Gut mit Buchwert 1 € und Status 'Abgeschrieben' an: kein Fehler.",
      "Inventarnummer ist eine ganze Zahl; Text wie '320-001' wird abgelehnt.",
      "Konten SKR03 (Beispiele der Übergabe): Software Anlagekonto 27 mit AfA 4822, Pkw 320 mit AfA 4832, Betriebs- und Geschäftsausstattung 410 mit AfA 4830. Andere Güter: Konto per list_posting_accounts (search) bestimmen.",
      "Geringwertige Posten mit Restbuchwert 1 € brauchen keine Abschreibung: weglassen oder mit 'Anlagegut nicht abschreiben' und Übernahmewert 1,00 € anlegen.",
      "Korrektur: 'Anlage löschen' entfernt das Gut; bereits gebuchte AfA bleibt und muss im Journal geprüft oder storniert werden (cancel_posting).",
    ],
    ablauf: [
      "Vorbereiten: resize_window 1440 x 900 (danach sind Koordinatenklicks unzuverlässig: immer Refs über find oder read_page mit filter=interactive nutzen). Am Ende resize_window mit preset=desktop.",
      "Menü: der erste der zwei Buttons nach dem Suchfeld (drei Punkte) öffnet das Menü, der zweite nur den Filter. Eintrag 'Bestehendes Anlagegut übernehmen' per find suchen (Text kommt mehrfach vor; scheitert der Klick mit 'entirely outside the viewport', den nächsten Ref nehmen).",
      "Dialogfelder (DOM-Name): Inventarnummer inventory_number, Bezeichnung name, Anschaffungsdatum date_purchase, Anschaffungsbetrag amount_purchase, Übernahmedatum date_takeover, Übernahmebetrag amount_takeover, Anlagekonto asset_postingaccount, Radio depreciation-status (depreciable / not_depreciable), Abschreibungskonto depreciation_postingaccount, Abschreibungsdauer depreciation_months_total, Checkbox amount_target_book_value (Erinnerungswert).",
      "Textfelder: Ref anklicken, dann type (form_input setzt diese Felder nicht zuverlässig). Beträge als 4400,00, Daten als TT.MM.JJJJ.",
      "Inventarnummer ist mit der nächsten freien Zahl vorbelegt und beim Tippen wird angehängt (aus '2' plus '34' wird '234'): Vorbelegung übernehmen oder per triple_click markieren und neu tippen (cmd+a plus Backspace leert nicht zuverlässig).",
      "Datumsfelder öffnen einen Datepicker, der das nächste Feld überdeckt: schließen per Klick auf den Dialogtitel (vorher einmal einen Screenshot machen, sonst lehnt das Tool Koordinatenklicks ab). Nie auf das X des Dialogs klicken: das schließt und leert das Formular.",
      "Konten: Feld anklicken, Kontonummer tippen (z. B. 27), dann ArrowDown und Return. Nur so wird der Eintrag übernommen (die Listeneinträge sind per Ref nicht klickbar). Wird das nächste Feld vor der Bestätigung getippt, landet die Eingabe im falschen Feld (Fehlerbild '27; EDV-Software4822'): Feld leeren, neu auswählen.",
      "Vor dem Speichern per javascript_tool prüfen: [...document.querySelectorAll('[name=inventory_number],[name=name],[name=date_purchase],[name=amount_purchase],[name=date_takeover],[name=amount_takeover],[name=asset_postingaccount],[name=depreciation_postingaccount],[name=depreciation_months_total]')].map(i=>i.name+'='+i.value). Die Kontofelder müssen Nummer und Klartext enthalten (z. B. '27; EDV-Software (Anlagevermögen)'), nicht nur '27'.",
      "'Übernehmen' (Submit unten rechts) per Ref klicken, dann im Dialog 'Rückwirkende Abschreibungsbuchungen' per find 'Bestätigen' klicken (bei Anschaffung in einer früheren Periode normal). Der erste Klick auf 'Übernehmen' reagiert manchmal nicht sichtbar: vor einem zweiten Klick mit get_page_text prüfen, ob der Bestätigungsdialog schon da ist, sonst entstehen Doppelanlagen.",
      "Erfolg ist das grüne Banner 'Das Anlagegut wurde erfolgreich in die Anlagenverwaltung übernommen'. Danach die Seite per navigate neu laden (alte Refs sind veraltet).",
      "Verifikation je Gut: Zeile aufklappen und Anlagekonto, AfA-Konto, kumulierte Abschreibung (= AK minus Buchwert), AfA-Ende, Nutzungsdauer, Übernahmedatum, Übernahmewert prüfen. Journal (Menü Erweitert, /postings/free/): eine AfA-Buchung pro Monat ab Übernahmedatum, keine davor. Jahres-AfA gegen die Spalte 'AfA' im Anlagenverzeichnis des Vorsystems abgleichen.",
    ],
    buchungen: [
      "Beispiel (erfunden), Übernahme 01.01.2026: Pkw, angeschafft 02.12.2020, AK 30.000,00, Übernahmewert 4.400,00, Konto 320, AfA 4832, 72 Monate: AfA-Ende 30.11.2026, 11 Restmonate, rund 400 €/Monat, danach Buchwert 1 €. Software, angeschafft 01.02.2023, AK 3.600,00, Übernahmewert 100,00, Konto 27, AfA 4822, 36 Monate: AfA-Ende 31.01.2026, 1 Restmonat, 99 €, Status 'Abgeschrieben', Buchwert 1 €.",
    ],
    achtung: [
      "Kleine Abweichungen sind zu erwarten: bei Gütern, die im Übernahmejahr auslaufen, bucht BHB 1 € weniger (Erinnerungswert bleibt stehen); die Monatsverteilung kann abweichen (BHB verteilt den Restwert auf seine Restmonate, das Vorsystem oft gleichmäßig auf 12). Für die EÜR zählt nur die Jahressumme.",
      "Nicht geprüft: ob die Übernahme das Anlagekonto in der Bilanz mit einem Saldo versieht. Es wurde bewusst keine zusätzliche Eröffnungsbuchung gegen 9000 gebucht (Doppelungsgefahr); laut BHB-Wiki genügen für die EÜR die Anfangsbestände der Zahlungskonten. Bei Bedarf die Salden der Anlagekonten im Journal kontrollieren; für Bilanzierer mit dem Steuerberater klären.",
      "Doppelanlage: Zeile aufklappen, Dreipunktmenü, 'Anlage löschen', danach das Journal auf bereits erzeugte AfA prüfen.",
      "Die DOM-Namen und Abläufe stammen aus einer Browser-Sitzung und können sich mit einem BHB-Update ändern: bei Abweichung neu über read_page ermitteln, nicht raten.",
      "Das Journal ist per list_postings oder get_account_ledger lesbar; bei einem Clientfehler dort ('outputSchema draft-07') stattdessen die Oberfläche nutzen.",
    ],
    konnektor: [
      "Zahlungsbuchungen auf Anlagenkonten per API legen kein Anlagegut an (siehe Warnung bei add_*_postings). Neuanschaffungen ebenfalls in der Oberfläche erfassen ('Erfassen' nach Bestätigung der Buchung), nicht von Hand abschreiben.",
    ],
  },
  {
    id: "festgeschriebene_loeschen",
    titel: "Festgeschriebene Zahlungen, Belege und Buchungen entfernen oder korrigieren (GoBD)",
    quelle: "Löschen von festgeschriebenen Zahlungen und Belegen (11422252682781); GoBD konformes Arbeiten mit BuchhaltungsButler (11432424987037); Revisionssicheres Kassenbuch einrichten und auswerten (11467646903069)",
    regeln: [
      "Festgeschriebene Zahlungen und Belege lassen sich aus Gründen der Revisionssicherheit nicht löschen. Auch hochgeladene Belege werden nie physisch gelöscht: ein 'gelöschter' Beleg bleibt im Archiv, ist über den Filter 'Gelöschte Belege' sichtbar und lässt sich wiederherstellen. Das Upload-Kontingent bekommt man durch Löschen nicht zurück.",
      "Zahlung mit festgeschriebener Buchung (Oberfläche): entweder eine zweite 'falsche' Zahlung mit gleichem Betrag und umgekehrtem Vorzeichen anlegen und beide auf das Interimskonto (1590 | 1370) kontieren (die Buchungen gleichen sich aus); oder die Zahlung mit leerem Buchungskonto speichern: das löscht die festgeschriebene Buchung, im Hintergrund entsteht eine Stornobuchung, die Zahlung bleibt offen (Exporte und Auswertungen warnen dann wegen ungebuchter Geschäftsvorfälle).",
      "Beleg mit festgeschriebener debitorischer/kreditorischer Buchung: erst die Buchung am Beleg entfernen ('Buchung bearbeiten', 'Buchung entfernen', bestätigen). BuchhaltungsButler legt dabei eine Stornobuchung an, die auch nach dem Löschen des Belegs bestehen bleibt, damit die SuSa ausgeglichen bleibt. Danach lässt sich der Beleg löschen.",
      "Offene-Posten-Buchhaltung: ein Beleg ist fest mit der zugewiesenen Zahlung verbunden, solange diese Zahlung verbucht ist. Zuerst die Buchung an der Zahlung lösen, dann die Belegzuweisung aufheben, dann den Beleg löschen.",
      "Revisionssicheres Kassenkonto: Zahlungen sind nur per Storno änderbar ('Zahlung löschen' erzeugt automatisch den Storno).",
      "Importierte CSV-Buchungen mit Festschreibekennzeichen werden festgeschrieben übernommen, das Festschreibedatum wird auf den Importtag gesetzt.",
    ],
    konnektor: [
      "cancel_posting löscht nicht festgeschriebene Buchungen und storniert festgeschriebene per Gegenbuchung (nur mit freigegebenen IDs); delete_transaction legt bei einem revisionssicheren Konto eine Storno-Zahlung an und scheitert bei einer Zahlung mit festgeschriebener Buchung; unassign_receipt hebt eine Zuweisung auf; set_receipt_deleted löscht/stellt Belege wieder her.",
      "Zahlungen aus dem Archiv, die nicht mehr existieren sollen, lieber per Gegenzahlung auf Interimskonto neutralisieren, wenn kein Storno möglich ist.",
    ],
  },
  {
    id: "belege_upload_matching",
    titel: "Belegupload, OCR, Belegmatching, manuelle Zuweisung, fehlende Belege",
    quelle: "Belege hochladen und verarbeiten (11443147763101); Belegmatching verstehen und optimieren (11443781087389); Belege manuell einer Zahlung zuweisen (11443312093725); Zahlung durch Belegzuweisung erzeugen (11444714286621); Fehlende Belege identifizieren (11443881408285); Fehlermeldung beim Belegupload (11422121017757); Belegupload per E-Mail funktioniert nicht (11421494594077); Belegupload via Dropbox funktioniert nicht (11421652514845); E-Mail Weiterleitung benötigt Bestätigungscode (11421952068125); Belegzuordnung zu falschem Debitoren-/Kreditorenkonto (11421829670045); E-Rechnungen (20227969805853)",
    regeln: [
      "Wege: eigene E-Mail-Adressen für Eingangs- und Ausgangsbelege (der Absender muss autorisiert sein; bei Weiterleitungsregeln auch der ursprüngliche Absender), Dropbox/Google Drive/OneDrive, manueller Upload (höchstens 20 Belege je Schritt, danach die Beleganzahl unten auf der Seite als Prüfsumme nutzen), API, GetMyInvoices/InvoiceFetcher, Ausgangsrechnungen auch als debitorischer CSV-Buchungssatz. Ausgangsbelege per Bcc an die Ausgangsbeleg-Adresse schicken.",
      "Eigener Upload oder BHB-Kanal: Liegt die Datei nicht schon als Base64 im Gespräch, ist sie größer als wenige KB oder sind es mehrere, verweist du den Nutzer auf BHBs eigene Wege (E-Mail-Adresse für Eingangs- oder Ausgangsbelege, Dropbox/Google Drive/OneDrive, GetMyInvoices, Scan-App), statt `upload_receipt` zu nutzen: Eine Rechnungs-PDF ist als Base64 im Aufruf Zehntausende Token lang, und ein falsches Zeichen macht sie unbrauchbar. Ob diese Wege das Monatskontingent schonen, ist nicht belegt (vermutlich zählt jede Anlage); vorher das Restkontingent erfragen, die OCR liest Rechnungsnummer, Betrag und Gegenpartei selbst (nach dem Eingang mit `list_receipts` und `invoicenumber` prüfen) und BHB warnt nicht vor Duplikaten. Nachträglich an einen bestehenden Beleg ohne Datei lässt sich keine Datei anhängen.",
      "Formate: PDF, JPEG, PNG, TIFF, BMP, GIF, ZUGFeRD (PDF mit XML), XRechnung (XML). Höchstens 50 Seiten und 20 MB je Datei (per E-Mail 10 MB). Die OCR (ABBYY) liest die ersten Seiten (bis Seite 3), ab vier Seiten gibt es keine automatische Erkennung und keinen OCR-Volltext: Daten nachtragen. Ein abweichendes Leistungsdatum erkennt die OCR nie. Eine falsch gelesene USt/VSt hat keine Wirkung: maßgeblich ist die bei der Buchung gewählte Steuer.",
      "Erkennung verbessern: Unternehmensdaten vollständig (eigene IBAN und USt-ID dienen als Ausschlusskriterium; fehlen sie, werden Belege dem falschen Debitor/Kreditor zugewiesen), IBAN und USt-ID in den Debitoren/Kreditoren-Stammdaten, E-Rechnung statt PDF nutzen (keine OCR nötig). Die Gegenpartei lernt das System aus Korrekturen.",
      "Upload-Fehler: 'Dateityp wird nicht unterstützt' (Format wandeln), 'Datei kann nicht verarbeitet werden' (meist schreibgeschütztes PDF: als normales PDF drucken oder online umwandeln). Dropbox: nie mehr als 50 Dateien auf einmal, Ordnerstruktur nicht ändern, Belege nicht im Überordner ablegen, Upload-Limit beachten (wartende Belege laden erst nach einem neuen erfolgreichen Upload). E-Mail: Apple-Mail-'Inline-Attachments' werden nicht gelesen ('In reinen Text umwandeln'), bei Weiterleitung mit Bestätigungscode (Gmail) ein Zwischenpostfach oder Zapier nutzen.",
      "Matching: Beleg und Zahlung werden nur verknüpft, wenn der Betrag übereinstimmt (Fremdwährungsbelege und Zahlungen mit Skonto werden nicht gematcht) und das Rechnungsdatum höchstens 90 Tage vor bis 30 Tage nach der Zahlung liegt. Vorselektion bis 1.000 Belege; Rangfolge: Betrag plus Rechnungsnummer (als alleiniger Wert im Verwendungszweck), Betrag plus Gegenpartei, Betrag. Eine bereits verbuchte Zahlung wird nicht mehr gematcht.",
      "Payment Reference (E-Commerce): bei PayPal/Amazon/Stripe liefert BuchhaltungsButler die Referenz an der Zahlung selbst. Per API/Import muss sie im Feld Zahlungsreferenz mitgegeben werden, bei Belegen ebenfalls (bei klassischem Upload muss sie auf dem Beleg hinter einem Signalwort stehen: Verwendungszweck, Purpose, Zahlungs-ID, Transaction-id, Referenz-Nr, Reference-ID, Referenz, Reference, Zahlungsreferenz, getrennt durch Satzzeichen und Leerzeichen, z. B. 'Referenz: 123456abc'; nicht 'Referenz123456abc').",
      "Manuell zuweisen: am Beleg ('Zahlung zuweisen') oder an der Zahlung ('Belege zuweisen'). Standardmäßig sieht man bei Zahlungsausgängen die Eingangsbelege und bei Eingängen die Ausgangsbelege: für Gutschriften/Korrekturen den Filter anpassen. Mehrere Belege je Zahlung nur manuell; DATEV kann mehrere debitorisch/kreditorisch erfasste Belege je Zahlung nicht korrekt ausziffern: dann ein sonstiges Basiskonto (Verrechnungskonto) anlegen und je Beleg eine manuelle Zahlung hinzufügen. Einen Beleg mehreren Zahlungen zuweisen: Filter von 'unbezahlt' auf 'alle' stellen.",
      "'Beleg erzeugt Zahlung': Zuweisung eines Eingangsbelegs zu einem manuellen Zahlungskonto erzeugt die Zahlung (Datum = Belegdatum); nachträgliche Korrekturen am Beleg passen die Zahlung an. Standard bei manuell angelegten Konten.",
      "Fehlende Belege: Zahlungen mit Filter 'Fehlender Beleg' prüfen; was keinen Beleg braucht, als 'beleglos' markieren; fehlt ein Beleg grundsätzlich, einen Kommentar mit dem Sachverhalt hinterlegen, damit der Steuerberater ihn einordnen kann. BuchhaltungsButler warnt nicht vor doppelt hochgeladenen Belegen: erst prüfen, ob der Beleg nur nicht zugeordnet wurde; Filter 'Duplikatsverdacht'.",
      "Archiv: Originale bleiben unveränderbar gespeichert; mangels Wirtschaftsprüfertestat rät BuchhaltungsButler nicht, Papierbelege zu vernichten.",
      "Aufbewahrung (§ 147 Abs. 3 AO und § 257 Abs. 4 HGB, amtlicher Text gelesen 09.11.2026): Buchungsbelege, also auch Rechnungen, acht Jahre; Bücher, Jahresabschlüsse und Inventare zehn Jahre; empfangene und versandte Handels- und Geschäftsbriefe einschließlich E-Mails sechs Jahre. Die Frist beginnt mit dem Schluss des Kalenderjahres. Die acht Jahre gelten für alle Unterlagen, deren alte Zehnjahresfrist am 31.12.2024 noch lief (Art. 97 § 19a Abs. 2 EGAO); für Banken, Versicherungen und Wertpapierinstitute bleiben es zehn Jahre. Eine E-Rechnung ist im Empfangsformat (XML) aufzubewahren. Vor set_receipt_deleted bedenken: auch ein gelöschter Beleg muss in BHB erhalten bleiben, bis die Frist abgelaufen ist.",
    ],
    konnektor: [
      "Prüfen und Korrigieren von Belegdaten (Gegenpartei, Nummer, USt) geht per API nicht: siehe belegpruefung.",
      "upload_receipt/create_receipts: payment_reference setzen; vorher list_receipts (counterparty, invoicenumber) gegen Duplikate; assign_receipts_to_transactions für Fälle, die nicht automatisch matchen; add_comment für den Hinweis an den Steuerberater; die Zahlung 'beleglos' markieren kann nur die Oberfläche.",
    ],
  },
  {
    id: "belegpruefung",
    titel: "Belegprüfung und Korrektur von Belegdaten (nur Weboberfläche)",
    quelle:
      "Übergabe des Teams (07.10.2026): API-Tests gegen Spec v1.9.1 und die Live-API, Mitschnitt der Weboberfläche beim Prüfen eines Belegs. Kein BHB-Artikel.",
    regeln: [
      "Ein Beleg gilt in der Weboberfläche als geprüft, wenn sein Bearbeiten-Dialog gespeichert wurde. Intern wechselt dabei confirmationStatus von 'unconfirmed' auf 'confirmed'. Prüfen und Korrigieren sind ein Schritt: der Dialog überträgt alle Belegfelder (Rechnungssteller, Empfänger, Rechnungsnummer, Datum, Leistungsdatum, Betrag, Währung, USt-Satz, Fälligkeit).",
      "Die Weboberfläche nutzt dafür POST /receipts/dialog-receipt-details mit action=editReceipt auf app.buchhaltungsbutler.de. Dieser Pfad verlangt eine angemeldete Browser-Sitzung; API-Zugangsdaten (Basic-Auth, api_key) werden mit 401 abgelehnt. Der Login ist durch reCAPTCHA geschützt.",
      "Die API hat keinen Endpunkt, um Belegfelder zu ändern oder den Prüfstatus zu setzen: unter /receipts gibt es nur get, add, addBatch, upload, delete, restore und assigned-transactions/get. Auch undokumentierte Kandidaten (u. a. receipts/update, receipts/edit, receipts/confirm, settings/update/receipt) antworten mit 404 oder 'invalid type'. confirmationStatus fehlt auch in der ungekürzten Antwort von receipts/get.",
      "Ersatzsignal per API: list_receipts mit date_since_last_modified (z. B. '2000-01-01 00:00:00') liefert nur Belege, die in der Weboberfläche bearbeitet wurden. Hochladen, Zahlung zuordnen, Zahlung buchen und Kommentieren setzen das Signal nicht. Belege, die dort fehlen, sind ungeprüft. Das ist eine Beobachtung, kein dokumentiertes Prüfkennzeichen.",
      "Typische OCR-Fehler bei Gutschriften und Provisionsabrechnungen (Aussteller ist der Zahler): die eigene Firma (Rechnungsempfänger) landet als Gegenpartei, eine Kunden- oder Kreditorennummer statt der Abrechnungsnummer als Rechnungsnummer, der USt-Satz fehlt. Der Dateiname übernimmt den falschen Namen und ändert sich beim späteren Korrigieren nicht.",
    ],
    ablauf: [
      "Im Browser: Beleg öffnen, Felder gegen das PDF korrigieren, speichern. Danach list_receipts mit date_since_last_modified: der Beleg muss jetzt in der Liste stehen.",
      "Der Beleg wird über Belegdatum, Rechnungsnummer und Betrag gefunden; die id_by_customer der API zeigt die Weboberfläche nicht an.",
    ],
    achtung: [
      "Alternative mit aktivierter Debitoren-/Kreditorenbuchhaltung: ein Beleg lässt sich dann per add_receipt_postings buchen und gilt laut Beobachtung in der Oberfläche danach als geprüft. Per API nicht verifiziert: ohne Aktivierung lehnt BHB mit Fehler 12 'debtor posting is not activated' ab. Das Buchen korrigiert keine falschen Felder, und ein unvollständiger Beleg wird mit Fehler 13 'the receipt is not valid, please complete the data' abgelehnt.",
      "Die Aktivierung geht nur in der Oberfläche und ändert die Buchungslogik des ganzen Mandanten (Belege werden zum Belegdatum auf den Debitor gebucht, die Zahlung gleicht ihn aus). Bei EÜR mit Ist-Versteuerung vorher mit dem Steuerberater klären (siehe ist_versteuerer_debitoren und debitoren_kreditoren_logik).",
      "Ersetzen statt Ändern (Buchung zurücknehmen, set_receipt_deleted, neu hochladen, zuordnen, buchen) korrigiert die Daten, setzt aber den Prüfstatus nicht, kostet Upload-Kontingent und funktioniert bei E-Rechnungen nicht: dort ignoriert BHB die mitgegebenen Felder.",
    ],
    konnektor: [
      "Fehler vermeiden statt korrigieren: bei upload_receipt counterparty, invoice_number, date, amount und vat_rate selbst aus dem PDF setzen, nicht der OCR überlassen (wirkt nicht bei E-Rechnungen).",
      "Nach dem Upload get_receipt mit extract_text aufrufen und die Felder gegen den PDF-Text vergleichen; Abweichungen dem Nutzer mit Belegdatum, Rechnungsnummer und Betrag zur Korrektur in der Weboberfläche nennen.",
    ],
  },
  {
    id: "eigenbeleg",
    titel: "Eigenbeleg bei verlorenem Originalbeleg",
    quelle: "Eigenbelege (20426914295453)",
    regeln: [
      "Eigenbelege entstehen in der Oberfläche direkt an der Zahlung ('Eigenbeleg erstellen'); Gegenpartei, Datum und Betrag kommen aus der Zahlung. Erst prüfen, ob das Original gefunden oder nachgefordert werden kann: nur damit ist der Vorsteuerabzug zulässig.",
      "Ein Eigenbeleg ist Betriebsausgabe, berechtigt aber nicht zum Vorsteuerabzug: Steueroption 'ohne USt./VSt.' und ein Aufwandskonto OHNE Steuerautomatik (z. B. Wareneingang 3200 | 5200 statt 3400 | 5400).",
      "Bei Geschäftsvorfällen über 250 € empfiehlt sich die Adresse der Gegenpartei. Beim Grund 'Sonstiges' ist eine Erläuterung Pflicht.",
      "Nach dem Erstellen ist der Eigenbeleg nicht mehr änderbar (fortlaufende Nummer, digitale Signatur/GUID, mit dem Namen des Nutzers und den Unternehmensdaten). Er liegt unter den Eingangsbelegen (Suche 'Eigenbeleg') und ist mit der Zahlung verknüpft.",
      "Wird das Original später gefunden: den Eigenbeleg im Eingangsbereich löschen (die Zuordnung zur Zahlung fällt weg; die Nummer bleibt vergeben, gelöschte lassen sich wiederherstellen), das Original hochladen, zuordnen und die ursprüngliche Buchung ohne Steuer anpassen, falls auf dem Original Steuer steht.",
      "Das Recht, Eigenbelege zu erstellen, haben Admin, Steuerberater und Standardnutzer; wer kein Finanzkonto sehen darf, kann keine erstellen.",
    ],
    konnektor: ["Keine API für Eigenbelege. Für Bewirtungsbelege gibt es generate_entertainment_receipt und generate_and_upload_entertainment_receipt."],
  },
  {
    id: "debitoren_kreditoren_logik",
    titel: "Debitoren und Kreditoren: Logik, Modi, Ausgleich, Doppelerfassung",
    quelle: "Grundlagen zur Arbeit mit Debitoren und Kreditoren (11451892160797); Mit Debitoren und Kreditoren buchen (11452107588893); Debitoren und Kreditoren aktivieren und einrichten (11451725464477)",
    regeln: [
      "Debitor = Kunde, Kreditor = Lieferant; relevant, sobald Rechnungs- und Zahlungsdatum auseinanderfallen (offener Posten). Bilanzierende Unternehmen müssen Eingangs- und Ausgangsrechnungen zum Leistungsdatum erfassen; Soll-Versteuerer sollten Ausgangsrechnungen debitorisch buchen, sonst wird die USt womöglich zu spät gemeldet. Die Umstellung nur zum Jahreswechsel und mit dem Steuerberater.",
      "Die Vorsteuer muss, egal ob Soll- oder Ist-Versteuerer, zum Rechnungsdatum geltend gemacht werden. Wird die Rechnung erst in einer späteren Periode bezahlt, kreditorisch erfassen; sonst ist die Vorsteuer frühestens bei Zahlung buchbar, und bei der Prüfung kann der Abzug versagt werden (5-Jahres-Frist).",
      "Selektiv buchen spart Aufwand: den Monat über Aufwand/Erlös an der Zahlung buchen und nur Rechnungen, die in der Periode nicht bezahlt wurden, debitorisch/kreditorisch erfassen.",
      "Aufwand/Erlös und die Steuer werden am Beleg gebucht. Die Zahlung gleicht nur den offenen Posten aus, IMMER ohne Steuer (vat 0_none), auch bei Ist-Versteuerung (die USt wird im Hintergrund von 'nicht fällig' auf 'fällig' umgebucht). Der Saldo aller D/K-Konten spiegelt sich auf Forderungen aus Lieferungen und Leistungen (1400 | 1200) bzw. Verbindlichkeiten (1600 | 3300).",
      "Keine Doppelerfassung: ist ein einer Zahlung zugeordneter Beleg debitorisch/kreditorisch gebucht, lässt sich die Zahlung nur gegen den Debitor/Kreditor buchen, nicht gegen Aufwand/Erlös. Umgekehrt lässt sich ein Beleg nicht D/K-buchen, wenn seine Zahlung schon auf Aufwand/Erlös gebucht ist: erst diese Buchung aufheben.",
      "Immer zuerst den Beleg buchen, dann die Zahlung: der Filter 'ungebucht' blendet sonst auch Belege einer verbuchten Teilzahlung aus.",
      "Konten mit 'Beleg erzeugt Zahlung' (Bank/Kasse/Auslagen als Basiskonto) lassen keine D/K-Buchung zu, weil die Zahlung zum Rechnungsdatum erzeugt wird. Soll eine bar bezahlte Eingangsrechnung trotzdem kreditorisch gebucht werden: mit 'automatischer Kontenzuordnung' hochladen, kreditorisch buchen, die Zahlung in der Kasse manuell anlegen.",
      "Aktivierung (Einstellungen, Buchhalterische Einstellungen): Modus 'Selektiv' (ohne vorhandenen Debitor/Kreditor wird nicht automatisch D/K-gebucht) oder 'Sammelkonto' (Debitoren-Sammelkonto 10000, Kreditoren-Sammelkonto 70000). Existiert ein eigenes Konto zur Gegenpartei, wird es in beiden Modi gewählt. Die EÜR-Auswertung gibt es nur bei ausgeschalteten Debitoren/Kreditoren.",
      "Skonto immer an der Zahlung als negativer Split buchen, der volle Rechnungsbetrag steht auf dem Beleg (Thema skonto).",
    ],
    konnektor: [
      "add_receipt_postings (creditor/debtor) für den Beleg, dann der Ausgleich mit add_transaction_postings (Split auf die Personenkontonummer, vat 0_none, receipt_id_by_customer) oder confirm_payment. list_posting_accounts mit exclude_* zeigt Debitoren/Kreditoren.",
    ],
  },
  {
    id: "ust_va_zm",
    titel: "Umsatzsteuer-Voranmeldung, Zusammenfassende Meldung und ihre Warnungen",
    quelle: "Umsatzsteuer-Voranmeldung (USt.-VA) erstellen und übermitteln (11473240647965); Zusammenfassende Meldung (ZM) erstellen (11473312092445); Berichtigte Umsatzsteuer-Voranmeldung (11469981205277); Konsolidierte USt.-VA (11473051798941); Warn- und Fehlermeldungen bei der USt-VA (11432104747677); Buchungskonten den Kennziffern der USt.-VA zuordnen (11472964130461)",
    regeln: [
      "Voranmeldungszeitraum (§ 18 Abs. 2 UStG, amtlicher Text gelesen 09.11.2026): grundsätzlich das Kalendervierteljahr; monatlich, wenn die Steuer des Vorjahres mehr als 9.000 € betrug; bei höchstens 2.000 € Vorjahressteuer kann das Finanzamt von den Voranmeldungen befreien (dann nur die Jahreserklärung). Bei einem Überschuss von mehr als 9.000 € im Vorjahr kann der Kalendermonat gewählt werden (§ 18 Abs. 2a). Kleinunternehmer geben keine Voranmeldung ab, außer für § 13b und i.g.E. (Thema kleinunternehmer). Den Vorjahreswert liefert die API nicht: im Zweifel den Nutzer oder Steuerberater fragen.",
      "USt-VA und ZM entstehen unter Abschluss in der Oberfläche und werden von dort per Elster übermittelt (mit dem Zertifikat von BuchhaltungsButler, § 87d AO; kein eigenes Zertifikat nötig). Das Übermittlungsprotokoll wird NICHT gespeichert: extern ablegen. Berichtigte Anmeldung: Checkbox 'berichtigte Anmeldung'. Konsolidierte USt-VA (mehrere Unternehmen, eine Steuernummer) geht nicht in BuchhaltungsButler, sondern per ElsterOnline mit eigenem Zertifikat aus den Werten der einzelnen Accounts. Eine korrigierte ZM nach der Übermittlung ist nur über ElsterOnline möglich.",
      "Kennziffern: get_ustva_position liefert die Zuordnung (nach Steuerschlüssel: 19 % Kz 81, 7 % Kz 86, i.g.E. 19 % Kz 89 und 61, i.g.E. 7 % Kz 93 und 61, Vorsteuer Kz 66, §13b EU (19_both_506) Kz 46/47 und 67, §13b Andere Leistungen (19_both_511) Kz 84/85 und 67; dazu die Konten mit fester Position). Umsatzsteuerkonten lassen sich nicht direkt bebuchen, weil der Umsatz aus der gebuchten Steuer zurückgerechnet und abgerundet wird.",
      "ZM: berücksichtigt Sonstige Leistungen an Unternehmen in der EU (8336 | 4336) und Lieferungen an Unternehmen in der EU (8125 | 4125) sowie darauf basierende individuelle Konten; Datum ist das Rechnungsdatum. Die gemeldeten Umsätze müssen mit der USt-VA übereinstimmen: Umsatzart L = Kz 41, S = Kz 21. Beim Debitor die USt-ID speichern, sonst fehlt sie in der ZM.",
      "Warnung 'Buchungen auf dem Konto XXXX': das Konto wird in der USt-VA nicht korrekt ausgewertet (z. B. 'Leistungen nach § 13b UStG ohne Vorsteuerabzug' 3165 | 5965): die USt-VA dann in Elster machen und die Steuer dieser Buchungen von Hand berechnen.",
      "Warnung 'Buchungen entgegen der normalen Logik' (Zahlungsausgang als Erlös oder Eingang als Aufwand über 100 € je Buchung bzw. 400 € insgesamt): oft gewollt (Rückerstattung, Storno), sonst ein Fehler; für durchlaufende Posten das Interimskonto 1590 | 1370 nehmen.",
      "Warnung 'unbestätigte Buchungen' (Zahlungen, bei Bilanzierern auch Belege mit Debitor/Kreditor, nicht verbucht) und 'nicht festgeschriebene Buchungen': vor der Übermittlung festschreiben (Abschluss, 'Jetzt festschreiben'), das Festschreibedatum muss älter als die Übermittlung sein. Warnung 'nicht verbuchte Belege': Vorsteuer gehört zum Rechnungs-/Leistungsdatum, periodenübergreifend bezahlte Belege deshalb kreditorisch buchen.",
      "Elster-Fehler wie 'Das Feld ... Telefon darf maximal 20 Zeichen enthalten' sind Formatfehler in den Unternehmensdaten (Systemdaten/Ansprechpartner, Allgemeine Firmendaten, Steuerliche Informationen): das letzte Wort der Meldung nennt das Feld; häufig auch Sonderzeichen im Firmennamen oder eine ungültige Steuernummer.",
    ],
    konnektor: ["get_ustva_position für die Kennziffer-Vorhersage; check_month_end meldet nicht festgeschriebene Buchungen; die Vorbereitung der USt-VA (Festschreiben, Übermitteln) nur in der Oberfläche."],
  },
  {
    id: "kleinunternehmer",
    titel: "Kleinunternehmer (§ 19 UStG): Grenzen, Rechnungen, Buchen, Hausregel",
    quelle:
      "Übergabe des Teams: Rechtsprüfung vom 09.11.2026 (docs/rechtsgrundlagen-steueraenderungen-2025-2028.md; § 19 UStG, § 34a UStDV, BMF 18.03.2025 III C 3 - S 7360/00027/044/105, BMF 10.11.2025 III C 2 - S 7300/00080/004/019) und API-Spezifikation 1.9.1",
    regeln: [
      "Seit 01.01.2025 (JStG 2024) sind die Umsätze eines Kleinunternehmers steuerfrei, wenn der Gesamtumsatz im Vorjahr 25.000 € nicht überschritten hat und im laufenden Jahr 100.000 € nicht überschreitet (§ 19 Abs. 1 UStG). Gezählt wird nach vereinnahmten Entgelten, ohne Hilfsumsätze, bestimmte steuerfreie Umsätze und Verkäufe von Anlagevermögen (§ 19 Abs. 2).",
      "Bereits der Umsatz, mit dem die Grenze überschritten wird, ist voll steuerpflichtig; es gibt keine Aufteilung und keinen Wechsel erst zum Jahresende (UStAE 19.1 Abs. 2 in der Fassung des BMF 18.03.2025). Ab da gelten Rechnungs-, Vorsteuer- und Erklärungspflichten der Regelbesteuerung. Entgelte für frühere Umsätze, die erst danach eingehen, sind bei Eingang regelbesteuert (UStAE 19.7 Abs. 1).",
      "Vorjahr über 25.000 €: das ganze laufende Jahr ist steuerpflichtig, auch wenn es darunter bleibt. Neugründer: im ersten Jahr gilt die Grenze von 25.000 € für den tatsächlichen Umsatz dieses Jahres (UStAE 19.1 Abs. 3).",
      "Verzicht auf die Kleinunternehmerregelung (§ 19 Abs. 3 UStG): unwiderruflich bis Ende Februar des zweiten Folgejahres, bindet mindestens fünf Kalenderjahre.",
      "Rechnungen: vereinfacht nach § 34a UStDV, Pflicht ist der Hinweis auf die Steuerbefreiung für Kleinunternehmer, umgangssprachlich reicht ('steuerfreier Kleinunternehmer'), auch bei Kleinbetragsrechnungen; in BHB in die Schlussbemerkung (final_provisions). Kein Steuersatz: ausgewiesene Umsatzsteuer schuldet der Kleinunternehmer nach § 14c UStG. Keine E-Rechnungspflicht (§ 34a Satz 3 UStDV), E-Rechnungen empfangen können muss er trotzdem.",
      "Vorsteuer: keine. Auch Leistungen vor einem absehbaren Wechsel zur Regelbesteuerung geben keinen Vorsteuerabzug; korrigiert wird nur über § 15a UStG mit den Bagatellgrenzen des § 44 UStDV (BMF 10.11.2025).",
      "§ 13b und innergemeinschaftlicher Erwerb bleiben steuerpflichtig (UStAE 19.1 Abs. 1): wer etwa Software-Abos bei ausländischen Anbietern hat, meldet die Umsatzsteuer an und zahlt sie, ohne Vorsteuer.",
    ],
    buchungen: [
      "Normale Eingangsrechnung: brutto auf das Aufwandskonto, vat 0_none.",
      "§ 13b und i.g.E. ohne Vorsteuer: 19_both_1_no_pre ('§13b 19/16% USt.'), 19_both_6506 (EU § 13b Abs. 1), 19_both_6511 (Drittland § 13b Abs. 2 Nr. 1), 19_both_6501, 19_both_2_no_pre (i.g.E. 19 %), 7_both_no_pre (i.g.E. 7 %). Welche Kennziffer der USt-VA sie treffen, mit get_ustva_position prüfen.",
      "Ausgangsrechnung: Positionen mit vat 0, Hinweis in final_provisions; Erlöse ohne Umsatzsteuer (0_none).",
    ],
    achtung: [
      "Die BHB-API liefert keinen Kleinunternehmer-Status. Er steht in der Hausregel: set_policy kleinunternehmer true, false oder null, nur auf Aussage des Nutzers oder Steuerberaters, nie aus den Buchungen geschlossen. Mit true lehnt create_invoice Steuerausweis ab, die Buchungstools melden Vorsteuer- und Umsatzsteuer-Codes, der Bewirtungsbeleg rechnet brutto.",
      "BHB bietet ein kostenpflichtiges Add-on 'USt. aber keine VSt.' ('Für Kleinunternehmer mit USt.-ID, die im EU-Ausland einkaufen'). Was es bewirkt, ist in der API nicht sichtbar (die Spezifikation erwähnt keine Add-ons); ob die Codes ohne Vorsteuer ohne Add-on angenommen werden, ist nicht geprüft.",
      "Die Grenzüberschreitung mitten im Jahr erkennt der Konnektor nicht selbst: der Nutzer hält den Gesamtumsatz nach (Zahlungseingänge), stellt BHB und die Hausregel um und spricht mit dem Steuerberater.",
    ],
    konnektor: [
      "get_policy / set_policy (kleinunternehmer), create_invoice (Prüfung bei kleinunternehmer true), add_receipt_postings, add_transaction_postings, add_free_postings (Warnungen), generate_entertainment_receipt (Vorgabe aus der Hausregel).",
    ],
  },
  {
    id: "geschaeftsveraeusserung",
    titel: "Geschäftsveräußerung im Ganzen (§ 1 Abs. 1a UStG) und Kundenstamm gegen Earn-Out-Provision",
    quelle:
      "Übergabe des Teams (09.11.2026): § 1 Abs. 1a, § 14c, § 15a Abs. 10, § 19 Abs. 2 UStG und § 24 Nr. 2, § 34 Abs. 2 EStG auf gesetze-im-internet.de, " +
      "UStAE Abschnitte 1.5, 9.1 Abs. 3, 14c.1 Abs. 10 und 11, 15.17 Abs. 3, 15a.2 Abs. 3, 15a.10 (Gesamtfassung Stand 19.10.2026), R 4.5 Abs. 6, R 16 Abs. 3 und 11, " +
      "H 16 (11) EStR/EStH 2025, R 7.1 Abs. 3 GewStR 2024 (BMF-Handbücher), BFH 09.11.2023 IV R 9/21 (nichtamtlicher Volltext), SKR03-Katalog von BHB. " +
      "Ergänzt 30.11.2026, Stand 24.12.2026: Jahressteuergesetz 2026 (BGBl. 2026 I Nr. 408, verkündet 22.12.2026; am BGBl.-Text gelesen 24.12.2026), §§ 14, 16 Abs. 2, 18 Abs. 3 EStG. " +
      "Vermerk mit Quellenprotokoll: docs/rechtsgrundlagen-geschaeftsveraeusserung-earn-out.md. Keine Steuerberatung.",
    regeln: [
      "Nicht steuerbar ist der Kaufpreis nur bei einer Geschäftsveräußerung im Ganzen (§ 1 Abs. 1a UStG): Die übertragenen Gegenstände müssen ein hinreichendes Ganzes bilden, mit dem ein Unternehmer die bisherige Tätigkeit fortführt (UStAE 1.5 Abs. 1). Unwesentliche Wirtschaftsgüter dürfen ausgenommen, wesentliche auch langfristig vermietet werden (Abs. 3). Teilbetrieb genügt (Abs. 6), Übertragung in Teilakten auch (Abs. 5), der Veräußerer muss nicht aufhören (Abs. 1a Satz 4), ein Wettbewerbsverbot im Kaufvertrag ist unschädlich (Abs. 4 Satz 8).",
      "Ein Earn-Out (umsatz- oder gewinnabhängiger Kaufpreisteil über mehrere Jahre) ist Entgelt für denselben Umsatz wie der Festpreis: bei einer Geschäftsveräußerung nicht steuerbar, keine Kennziffer in der USt-VA, auch nicht Kz 45, nichts nach § 17 UStG zu berichtigen.",
      "Gegenfall Kundenstamm: Wird nur der Kundenstamm übergeleitet (Kundenverträge enden, der Erwerber schließt Neuverträge, Anlagen und Forderungen bleiben), schuldet der Veräußerer Übergabe- oder Zuführungsleistungen oder hängt die Provision an seiner Mitwirkung, ist das keine Geschäftsveräußerung, sondern eine steuerpflichtige sonstige Leistung zu 19 % (UStAE 1.5 Abs. 1 Satz 5: Leistungen mit eigenständiger wirtschaftlicher Bedeutung). Rechnung mit Umsatzsteuer, Kz 81, Erwerber hat den Vorsteuerabzug.",
      "Zwei Prüffragen vor dem Buchen: (1) Steht die Zahlung im Vertrag als Kaufpreis für einen Betrieb oder Teilbetrieb, der als Ganzes übergeht? (2) Schuldet der Veräußerer dafür keine weitere Tätigkeit (Wettbewerbsverbot ausgenommen)? Zweimal Ja: 0_none. Einmal Nein: 19_vat. Mischfälle (Kaufpreis plus gesondert vergütete Übergangsberatung) werden getrennt abgerechnet.",
      "Rechnung bei Geschäftsveräußerung ohne Steuerausweis mit Hinweis auf § 1 Abs. 1a UStG. Ausgewiesene Steuer wird nach § 14c Abs. 1 UStG geschuldet, Berichtigung nur mit berichtigter Rechnung und beseitigter Gefährdung (UStAE 14c.1 Abs. 11), der Erwerber darf sie nicht abziehen (14c.1 Abs. 10). Nennt der Vertrag die Umsatzsteuer nur für einen Teil der Vergütung, die Nettoabrede für den Rest schriftlich klarstellen.",
      "Vorsteuer aus Kosten der Veräußerung (Berater, Vermittler, Anwalt) bleibt abziehbar nach dem Verhältnis der Gesamttätigkeit (UStAE 1.5 Abs. 7, 15.17 Abs. 3 Satz 4; EuGH C-408/98): 19_pre bei rein steuerpflichtigen Umsätzen. § 15a UStG: keine Berichtigung beim Veräußerer, der Erwerber tritt in den Zeitraum ein, der Veräußerer liefert die Angaben (§ 15a Abs. 10, UStAE 15a.10).",
      "Ertragsteuer Festpreis: Veräußerungsgewinn nach § 16 EStG im Jahr der Übertragung, Freibetrag § 16 Abs. 4 und Tarifermäßigung § 34 EStG möglich. Bei EÜR fingierter Wechsel zum Bestandsvergleich mit Übergangsgewinn als laufendem Gewinn (R 4.5 Abs. 6 EStR); Schlussrechnung macht der Steuerberater.",
      "Ertragsteuer Earn-Out, Veräußerung bis 31.12.2026: erst bei Zufluss als nachträgliche Betriebseinnahme (§ 24 Nr. 2 EStG), ohne Rückwirkung auf den Veräußerungsgewinn, ohne § 16 Abs. 4 und § 34 EStG, kein Wahlrecht (BFH 09.11.2023, IV R 9/21; H 16 (11) EStH).",
      "Ertragsteuer Earn-Out, Veräußerung ab 01.01.2027: Nach dem neuen § 16 Abs. 2 Satz 4 EStG (Jahressteuergesetz 2026, verkündet am 22.12.2026, BGBl. 2026 I Nr. 408) bedingte Kaufpreisteile zählen zum Veräußerungsgewinn des Jahres der Veräußerung, dessen Bescheid bei jedem Bedingungseintritt geändert wird (rückwirkendes Ereignis, § 233a Abs. 2a AO); sie fallen damit unter Freibetrag (§ 16 Abs. 4) und Tarifermäßigung (§ 34). Gilt erstmals für Veräußerungen nach dem 31.12.2026 (§ 52 Abs. 25a EStG neu), auch für Freiberufler (§ 18 Abs. 3) und Land- und Forstwirte (§ 14), entsprechend für GmbH-Anteile (§ 17 Abs. 2 Satz 7). Im Zweifel den Steuerberater fragen.",
      "Variable Vergütungen im Gegenfall (Provision für eine steuerpflichtige Leistung) sind kein Veräußerungspreis: laufende Betriebseinnahmen bei Zufluss, unabhängig vom Jahr; die Neuregelung ändert daran nichts.",
      "Gewerbesteuer: Veräußerungs- und Aufgabegewinn sowie nachträgliche Einkünfte einer natürlichen Person gehören nicht zum Gewerbeertrag (R 7.1 Abs. 3 Satz 1 und 2 GewStR), der Übergangsgewinn schon (Satz 7). Im Gegenfall sind die Provisionen gewerbesteuerpflichtig, solange der Betrieb fortbesteht (Freibetrag § 11 Abs. 1 GewStG 24.500 €).",
      "Kleinunternehmergrenze: nicht steuerbare Umsätze und Umsätze mit Anlagevermögen zählen nicht zum Gesamtumsatz (§ 19 Abs. 2 UStG); die steuerpflichtige Kundenstamm-Provision zählt.",
    ],
    buchungen: [
      "Geschäftsveräußerung, Veräußerer SKR03 (EÜR): Zahlung Festpreis Bank an 8829 (Sachanlagen, Buchgewinn; 8800 bei Buchverlust) und 8837 (immaterielle Werte wie Kundenstamm, Firmenwert; 8817 bei Buchverlust), vat 0_none, Buchungstext mit 'Geschäftsveräußerung § 1 Abs. 1a UStG, Kaufpreis fest, Vertrag vom ...'. Earn-Out bei jedem Zufluss auf 8837 oder ein eigenes Konto, 0_none, Text mit Periode und 'nachträgliche Betriebseinnahme § 24 Nr. 2 EStG'. Veräußerungskosten (Vermittler, Anwalt) mit 19_pre auf ein eigenes Konto oder 2309, nicht auf laufende Beratungskonten. Einbehalte des Erwerbers als negativer Split mit eigenem Beleg.",
      "Gegenfall Kundenstamm gegen Provision: Ausgangsrechnung mit 19 % je Abrechnungsperiode (Leistungszeitraum nennen), Zahlung Bank an Erlöskonto 19 % mit 19_vat; empfohlen ein eigenes Erlöskonto (z. B. 'Provisionserlöse Kundenstammübertragung') statt 8400, damit die Reihe in BWA und Steuerschätzung erkennbar bleibt. Der Bericht des Erwerbers (Umsatz je Kunde, Rohertrag) ist als Anlage zum Beleg die Aufzeichnung der Bemessungsgrundlage (§ 22 UStG). Ratenaufschläge auf Sockelbeträge sind Entgelt, kein steuerfreier Zins.",
      "Beispiel des Konnektors (erfunden): Betrieb verkauft zum 30.06. für 60.000 € fest (10.000 € Hardware auf 8829, 50.000 € Kundenstamm auf 8837, je 0_none), Vermittler 3.600 € netto plus 684 € Vorsteuer (19_pre) vom Erwerber einbehalten, Restbuchwerte 3.200 € über die Anlagenverwaltung auf 2315. Earn-Out Q3 2.750 € auf 8837, 0_none; bei Veräußerung bis 31.12.2026 laufend im Zuflussjahr, nicht begünstigt, bei Veräußerung ab 2027 nach der beschlossenen Neuregelung Teil des Veräußerungsgewinns des Veräußerungsjahres; in beiden Fällen bei einer natürlichen Person nicht gewerbesteuerbar.",
    ],
    ablauf: [
      "Vertrag lesen und die zwei Prüffragen beantworten; Ergebnis als Kommentar (add_comment) an die erste Zahlung hängen.",
      "Aufteilung des Festpreises auf Sachanlagen, immaterielle Werte und Warenbestand laut Vertrag oder Steuerberater; ohne Aufteilung zunächst alles auf 8837 mit Vermerk 'Aufteilung offen'.",
      "Rechnung erstellen (create_invoice): bei Geschäftsveräußerung Steuersatz 0 mit Hinweistext in final_provisions, im Gegenfall 19 %.",
      "Zahlungen buchen (add_transaction_postings), Anlagen in der Anlagenverwaltung ausbuchen (Thema anlagen_browser), Veräußerungskosten buchen.",
      "Monatsabschluss: In der USt-VA darf aus 0_none-Buchungen nichts stehen; audit_vat_period und die USt-VA-Vorschau prüfen.",
      "Übergabe an den Steuerberater: Summen- und Saldenliste, Kontenblätter der 88xx- und 23xx-Konten, offene Belege zum Stichtag (Übergangsgewinn), Liste der Wirtschaftsgüter mit laufendem § 15a-Zeitraum.",
    ],
    achtung: [
      "8820, 8801 und 8850 sind nach ihrem Namen Automatikkonten 19/16 %: nicht mit 0_none bebuchen, dafür 8829/8800/8837/8817.",
      "Restbuchwerte (2315/2316 bzw. 2310/2311) entstehen nur über das Ausbuchen in der Anlagenverwaltung; manuelle Abgangsbuchungen per API führen zu Doppelabgängen (Thema abschreibung).",
      "Übergangsgewinn bei EÜR wird laufend und gewerbesteuerpflichtig versteuert, nicht begünstigt; nach Sekundärquellen keine Verteilung auf drei Jahre (H 4.5 (6) EStH, nicht im Original gelesen).",
      "Das Urteil IV R 9/21 betrifft einen Mitunternehmeranteil; die Übertragung auf den Einzelbetrieb ist Schlussfolgerung über dieselben Normen und bei Fachautoren unbestritten, aber nicht vom BFH für den Einzelbetrieb entschieden. Für Veräußerungen ab 2027 ersetzt es die beschlossene Neuregelung, sobald sie verkündet ist.",
      "Bei einer Veräußerung ab 2027 gehört der Earn-Out nicht in den laufenden Gewinn des Zuflussjahres. Die Steuerschätzung (get_tax_position) unterscheidet das nicht; Earn-Outs dort herausrechnen und den Steuerberater die Erklärung des Veräußerungsjahres ändern lassen. Wie die Regel bei Körperschaften wirkt, ist nicht geprüft.",
      "Eigene Konten (manage_posting_account) nur mit dem Steuerberater anlegen (DATEV-Übernahme); die Nummern 8830 bis 8836 sind im BHB-Katalog frei, die DATEV-Belegung wurde nicht geprüft.",
      "Ob BHBs BWA die 88xx-Konten als Umsatz führt, ist nicht geprüft; die Steuerschätzung (get_tax_position) rechnet Veräußerungserlöse heute wie laufende Erlöse und kennt §§ 16, 34 EStG nicht.",
    ],
    konnektor: [
      "add_receipt_postings, add_transaction_postings, add_free_postings: Rückfrage in beide Richtungen bei Erlösbuchungen mit 'Geschäftsveräußerung', 'Earn-Out', 'Kundenstamm' im Buchungstext (19_vat wie 0_none) und bei 0_none auf 8820/8801/8850. create_invoice: Prüffragen bei solchen Positionen, Textvorschlag für den § 1 Abs. 1a-Hinweis. list_transactions/get_transaction: booking_hints bei passendem Verwendungszweck. get_ustva_position: Auskunft für 8800/8817/8829/8837.",
    ],
  },
  {
    id: "auswertungen",
    titel: "Auswertungen: BWA, SuSa, EÜR, Bilanz, GuV, Kontostand, Kassenbuch",
    quelle: "Leere oder fehlerhafte Auswertungen (11431990158365); Eine Einnahmenüberschussrechnung (EÜR) erstellen (11474039285405); Eine BWA erstellen (11473653935005); Summen- und Saldenliste (11474193643293); Zahlungskonten über Kontostand berechnen plausibilisieren (11474253173021); Monatsabschluss-Checkliste (Beta) (38676182512029)",
    regeln: [
      "Alle Auswertungen unter Abschluss berücksichtigen NUR bestätigte Buchungen. Eine leere oder zu kleine Auswertung heißt meist: unbestätigte Buchungen in Zahlungen (Filter 'ungebucht'), bei Debitoren/Kreditoren auch in Belege, und in Erweitert. Die Auswertung warnt bei unbestätigten Buchungen.",
      "EÜR: nur bei Gewinnermittlungsart EÜR und AUSGESCHALTETEN Debitoren/Kreditoren verfügbar; sie enthält zusätzlich zur BWA die vereinnahmte USt und die verauslagte Vorsteuer, deshalb weicht ihr Ergebnis von der BWA ab. EÜR und BWA lassen sich nach Kostenstellen aufschlüsseln (CSV-Export). Bei der BWA hilft bei Problemen ein kürzerer Zeitraum.",
      "SuSa: Anfangssalden müssen erfasst sein; ungebuchte Zahlungen fehlen darin. Kontenauswahl: alle, Zahlungs-, Sach-, Debitoren-, Kreditorenkonten oder einzelne. Die Summe der Buchungssätze im Drilldown kann von der Kontensumme abweichen, wenn nach dem Generieren noch gebucht wurde.",
      "Kontostand berechnen (Abschluss): Summe der Zahlungen eines Kontos bis zum Stichtag, zum Abgleich mit dem Kontoauszug. Ohne Anfangsbestand stimmt nur die Veränderung; Fremdwährungen werden nicht umgerechnet. Bei angebundenen Bank-/Kreditkartenkonten zeigt 'Zahlungen' den Stand laut Bank, bei manuellen Konten (Kasse, Auslagen, Verrechnungskonto) sowie PayPal/Amazon/eBay/Stripe den berechneten.",
      "Kassenbuch (nur mit revisionssicherem Kassenkonto): Sortierung nach Erfassungsdatum, nicht Zahlungsdatum; nachträglich erfasste Buchungen anderer Perioden zwischen den Zahlungen werden mit ausgegeben.",
      "Monatsabschluss-Checkliste (Beta) im Abschluss-Cockpit: Abschnitte abhaken, ausblenden, eigene Aufgaben/Abschnitte anlegen (gilt für den ganzen Account), Fortschritt je Kategorie speichern (pro Account und Monat, gemeinsam), Kontosalden ('Aktualisieren'; nach Monatsende fest zum Monatsletzten; den Bankstand trägt man selbst ein). Rollen Admin, Steuerberater, Standardnutzer.",
    ],
    konnektor: [
      "Per API: create_report/get_report (BWA, SuSa), get_account_ledger, calculate_account_balance (Kontostand berechnen), check_month_end. EÜR, GuV, Bilanz, Kassenbuch, OSS-Auswertung und die Checkliste gibt es nur in der Oberfläche.",
    ],
  },
  {
    id: "konten_einrichtung",
    titel: "Kontenrahmen, Sachkonten, Basiskonten, revisionssicheres Kassenkonto",
    quelle: "Kontenrahmen und Sachkontenlänge wählen (11465983139101); Individuelle Sachkonten anlegen (11454526317085); Informationen zu Basiskonten und zur Einrichtung (11465877273757); Basiskonten ausblenden oder löschen (11454462250909); Revisionssicheres Kassenbuch einrichten und auswerten (11467646903069)",
    regeln: [
      "Kontenrahmen: SKR 03, SKR 03 Gastro, SKR 03 Ärzte, SKR 04, SKR 42, SKR 45 (soziale Einrichtungen), SKR 49 (Vereine). Erkennbar an Kasse/Bank/Erlöse 19 %: SKR03 1000/1200/8400, SKR04 1600/1800/4400, SKR45 1220/1260, SKR49 920/945. Ein Wechsel setzt den Account zurück (löscht Konten, Zahlungen, Buchungen, individuelle Konten, Debitoren/Kreditoren, gespeicherte Vorschläge) und geht nur, solange nichts festgeschrieben ist (Support); sonst Periode abschließen, exportieren, per Mapping in einen neuen Account importieren.",
      "Sachkontenlänge 4 bis 8 Stellen, Debitoren/Kreditoren eine Stelle mehr (5 bis 9). Sie ist bei der Einrichtung festzulegen und später nicht änderbar.",
      "Individuelles Sachkonto: Nummer im selben Nummernkreis wie das Vorlagekonto, eindeutige Bezeichnung. Das Vorlagekonto bestimmt das Verhalten in den Auswertungen; steht in seinem Namen ein Steuersatz, ist es ein Automatikkonto und die Steuerautomatik wird übernommen (dann den Satz auch in den neuen Namen schreiben). Für freie Steuerwahl ein Vorlagekonto ohne Satz nehmen.",
      "Gesperrte Kontonummern für individuelle Sachkonten, SKR03: 1400, 1512, 1517, 1572, 1574, 1577-1579, 1589, 1600, 1712, 1717, 1763, 1765, 1771-1779, 1785-1787, 3089, 3151, 3152, 3154, 3155, 3440, 3553, 3732, 3735, 3737, 3739, 3740, 3742, 3747, 3749, 3792, 3793, 8333, 8340, 8732, 8735, 8747, 8749, 9303, 9313, 9314, 9333, 9334, 9336. SKR04: 1200, 1182, 1184, 1402, 1404, 1407-1409, 3261, 3270, 3300, 3801-3809, 3813, 3815, 3835-3838, 4333, 4340, 4732, 4735, 4747, 4749, 5189, 5440, 5553, 5732, 5735, 5737, 5739, 5740, 5742, 5747, 5749, 5792, 5793, 5951, 5952, 5954, 5955, 9303, 9304, 9313, 9314, 9333, 9334, 9336. Auf diese Konten ist auch kein Vortrag von Summen oder Salden möglich (Steuerkonten: Thema bilanz_integritaet).",
      "Basiskonto = Hauptkonto, Sachkonto = Gegenkonto. Das Basiskonto steht bei Geldeingang im Soll, bei Geldausgang im Haben; ein negativer Split kehrt das um. Manuelle Basiskonten (nicht verknüpfbares Bankkonto, Kasse, Auslagenkonto, Verrechnungskonto) können 'Beleg erzeugt Zahlung' nutzen.",
      "Zulässige Nummern je Typ (SKR03 | SKR04): Bank/Geldinstitut Bank 1200 | 1800, Bank 1 bis 4 1210-1240 | 1810-1840, Bank 5 1250-1288 | 1850-1888, Postbank 1100 | 1700 (1100, 1120, 1130 | 1710-1730), LZB 1190 | 1780, Bundesbank 1195 | 1790; Kasse 1000 | 1600, Nebenkasse 1010, 1020 | 1610, 1620; Sonstiges Basiskonto u. a. Verbindlichkeiten gegenüber Gesellschaftern 730 | 3510, Verrechnungskonto Gewinnermittlung § 4 Abs. 3 EStG (EÜR-Verrechnungskonto) 1371 | 1486, Sonstige Verbindlichkeiten 1700 | 3500, Darlehen 1705 | 3560, Kreditkartenabrechnung 1730 | 3610, Interimskonten 1792 | 3630, Privateinlagen 1890-1899 | 2180-2189 (SKR45 2120-2129).",
      "Wo 'Kasse' steht, erwartet das Finanzamt ein revisionssicheres Kassenbuch; sonst lieber ein Auslagenkonto oder das EÜR-Verrechnungskonto (nur für nicht Bilanzierungspflichtige; Einnahmen und Ausgaben direkt dagegen, kein Kassenbuch, Bankkonten nicht zwingend nötig; mit dem Steuerberater klären).",
      "Revisionssicheres Kassenkonto: Option 'Revisionssicher' beim Anlegen; Zahlungen sind nicht löschbar, nur per Storno; Bericht 'Kassenbuch'. 'Beleg erzeugt Zahlung' schreibt die Zahlung zum Zeitpunkt der Belegbestätigung ins Kassenbuch (keine Ordnung nach Belegdatum): bei nicht chronologischer Bearbeitung ausschalten und manuell buchen.",
      "Basiskonto löschen nur für Testkonten oder falsche Nummern und nur, wenn keine bestätigten Buchungen darauf liegen (die müssen vorher auf unbestätigt gesetzt werden). Bereits bebuchte, nicht mehr genutzte Konten nur ausblenden ('In der Dropdownliste der Basiskonten ausblenden').",
    ],
    konnektor: [
      "create_account (type bank/institution, cash, other; postingaccount_number im zulässigen Bereich; is_revision_safe), manage_account (update/delete, is_disabled_in_select), manage_posting_account (Sachkonto anlegen; bei gesperrter Nummer ergänzt der Konnektor die Fehlermeldung um den Hinweis), list_posting_accounts.",
    ],
  },
  {
    id: "einstellungen_aendern",
    titel: "Grundeinstellungen nachträglich ändern (Gewinnermittlung, Funktionsumfang, GWG/Sammelposten, Besteuerungsart)",
    quelle: "Gewinnermittlungsart nachträglich ändern (23423191873565); Funktionsumfang nachträglich ändern (23423036141213); Abschreibungsart zwischen GWG und Sammelposten ändern (11444878256413); Erklärungen zu Soll- und Ist-Versteuerung (11445000762781)",
    regeln: [
      "Gewinnermittlungsart (EÜR oder Bilanz): jederzeit unter Einstellungen, Steuerliche Einstellungen änderbar; die EÜR-Auswertung gibt es nur bei ausgeschalteten Debitoren/Kreditoren. Funktionsumfang: jederzeit unter Buchhalterische Einstellungen.",
      "GWG oder Sammelposten: unter Einstellungen, Buchhalterische Einstellungen, Abschreibungen. Je nach Wahl stehen andere Buchungskonten zur Verfügung (GWG 480 | 670). Beim CSV-Import mit Buchungen auf beiden Arten kommt 'Einzelne Konten sind bei Ihren derzeitigen Einstellungen nicht verfügbar': in zwei Schritten importieren (GWG-Buchungen abtrennen, Art umstellen, zurückstellen).",
      "Besteuerungsart: Einstellungen, Steuerliche Einstellungen, Besteuerungsart. Ist-Versteuerung: USt zum Zahlungszeitpunkt; Soll-Versteuerung: zum Leistungsdatum, dafür Ausgangsrechnungen debitorisch buchen. Die Vorsteuer wird in beiden Fällen immer zum Rechnungsdatum geltend gemacht. Ein Wechsel ändert auch vergangene Auswertungen (die Steuer wird bei der Auswertung berechnet).",
    ],
    konnektor: ["Keine dieser Einstellungen ist per API les- oder änderbar: den Nutzer fragen, welche Gewinnermittlungsart, Besteuerungsart und Debitoren/Kreditoren-Einstellung gelten."],
  },
  {
    id: "rechnungen_erstellen",
    titel: "Rechnungen, Angebote, Gutschriften, E-Rechnungen und Korrekturen erstellen",
    quelle: "Rechnungen, Angebote und Gutschriften erstellen (11454209365661); Stornorechnungen oder Rechnungskorrekturen erstellen (11454359040925)",
    regeln: [
      "Stammdaten kommen aus den Unternehmensdaten. Nummernkreise (Rechnung, Angebot, Gutschrift) unter Einstellungen, Rechnungseinstellungen: Zahlen sind Pflicht (mindestens eine), dazu Buchstaben, Trennzeichen und die Datumsvariablen TT, MM, JJJJ; hochgezählt wird die letzte Zahl (1001 gibt 1002; 'TT.MM.JJJJ-1001' wird zu '02.02.2023-1002').",
      "Entwurf: ohne Datum und Nummer gespeichert, Platzhalter 'Entwurf' als Nummer. Beim Finalisieren ersetzt BuchhaltungsButler ihn durch die nächste freie Nummer, nur wenn der Platzhalter stehen bleibt; eine eigene Nummer steht ohne das Wort 'Entwurf'.",
      "E-Rechnung (ZUGFeRD, XRechnung): Pflicht in den Unternehmensdaten sind Straße/Hausnummer, PLZ, Ort, Land und Steuernummer oder USt-ID; empfohlen Registergericht/-nummer, Inhaber, IBAN, BIC, Institut. Empfänger vollständig (Firma, Anschrift, E-Mail), Referenz beim Käufer (ohne Referenz '0') und bei öffentlichen Auftraggebern die Leitweg-ID. Liefer-/Leistungsdatum nur als Datum; deckt es einen Zeitraum ab, den letzten Tag nehmen.",
      "E-Rechnung in der Oberfläche (Schalter 'E-Rechnung', 30.10.2026 gesehen): erzeugt ZUGFeRD (PDF+XML) und XRechnung (XML) statt einer reinen PDF-Rechnung. Mit dem Schalter werden E-Mail, Straße, PLZ, Ort, Land und 'Referenz beim Käufer / Leitweg-ID' Pflicht (ohne Referenz '0'); das entspricht create_invoice mit e_invoice: true (street, zip, city, country, email, e_invoice_id; Standard '0'; Positionen mit vat 0 brauchen tax_type: Z, AE, K, G oder E). Bei Geschäftskunden (B2B) ist die E-Rechnung die Regel (Vorgabe des Nutzers), bei Privatkunden (B2C) ist eine PDF-Rechnung (e_invoice weglassen) zulässig. Auch die E-Rechnung wird nicht versendet.",
      "Stornorechnung/Rechnungskorrektur ist eine normale Rechnung mit negativem Betrag und wird automatisch als 'Rechnungskorrektur' bezeichnet; im Freitext 'Rechnungskorrektur zur Rechnung Nr. X vom TT.MM.JJJJ' angeben. Bei Debitoren dem Debitor zuweisen; bei Zahlung Rechnung UND Korrektur der Zahlung zuweisen (Thema gutschrift_verrechnen). Eine Gutschrift ist dagegen ein eigener Belegtyp.",
      "Ausgangsrechnung stornieren, zwei Wege: (1) Rechnungskorrektur (create_invoice_correction): ein zusätzlicher Beleg mit eigener Nummer und negativem Betrag, der aktiv bleibt; die Rechnung bleibt bestehen. (2) Direkt stornieren (set_receipt_deleted, deleted: true; in der Oberfläche 'Stornieren'): die Rechnung steht danach auf deleted: 1, es entsteht kein Gegenbeleg, die Nummer bleibt vergeben; per set_receipt_deleted deleted: false wiederherstellbar (am 29.10.2026 mit Testrechnungen geprüft). Direkt geht nur ohne festgeschriebene Buchung oder gebuchte Zahlung am Beleg. Bei 'stornieren' den Nutzer fragen, welchen Weg er will; ob eine ausgestellte, versandte oder bezahlte Rechnung direkt entfernt werden darf, entscheidet der Nutzer (ggf. mit dem Steuerberater), nicht der Konnektor. Ein Plan einer Wiederholungsrechnung bleibt in beiden Fällen bestehen.",
      "Dokumente umwandeln: Rechnung in Gutschrift, Angebot in Rechnung. Wiederkehrende Rechnung: die erste entsteht sofort, die nächste zum eingestellten Datum; Stoppen in 'Wiederkehrende Rechnungen'. Versand aus dem Account über die interne 'E-Mail für den Rechnungsversand' (Absender standardmäßig rechnungsversand@buchhaltungsbutler.de, eigene Absenderadresse möglich). Das Logo darf höchstens 20 MB groß sein. Jeder angelegte Kunde und Artikel wird für spätere Rechnungen gespeichert.",
      "E-Rechnungspflicht, Rechtsstand (amtliche Texte gelesen 09.11.2026): Pflicht bei Leistungen an andere Unternehmer im Inland (§ 14 Abs. 2 Satz 2 Nr. 1 UStG). Übergang nach § 27 Abs. 38 UStG, maßgeblich ist das Datum der Leistung, nicht das Rechnungsdatum: für Leistungen bis 31.12.2026 dürfen alle noch Papier oder (mit Zustimmung des Empfängers) PDF schicken; für Leistungen 2027 nur noch Aussteller mit höchstens 800.000 € Gesamtumsatz im Vorjahr (oder per EDI); ab 01.01.2028 müssen alle E-Rechnungen ausstellen. Empfangen können muss jedes inländische Unternehmen schon jetzt.",
      "Ausnahmen von der E-Rechnungspflicht (dürfen immer als sonstige Rechnung, also PDF oder Papier, gehen): Rechnungen bis 250 € brutto (Kleinbetragsrechnung, § 33 UStDV), Fahrausweise (§ 34 UStDV), Rechnungen von Kleinunternehmern (§ 34a UStDV, Thema kleinunternehmer), nach § 4 Nr. 8 bis 29 UStG steuerfreie Umsätze (§ 14 Abs. 2 Satz 2 UStG) und Rechnungen an Privatkunden.",
      "BMF-Schreiben vom 15.10.2026 (III C 5 - S 7287-a/00019/021/017): Besteht die Pflicht, muss auch die Berichtigung einer Rechnung als E-Rechnung mit dem Rechnungstyp für eine Berichtigung ausgestellt werden (Rn. 20); welcher Typ für ersetzende oder kumulierende Berichtigung und kaufmännische Gutschrift gilt, ist technisch noch offen, jede taugliche Art ist zulässig, wenn sich aus Rechnung und Berichtigungen die richtigen Angaben klar ergeben (Rn. 21). Anzahlungs- und Abschlagsrechnungen vor Beginn der eigenen Pflicht müssen keine E-Rechnung sein, auch wenn Leistung und Zahlung später liegen (Rn. 2). Bis 30.06.2030 darf eine Endrechnung die Anzahlungen in BT-113 ('Paid amount') als Summe abziehen, Details in BT-22 oder einem eingebetteten Anhang (Rn. 3, 4). Eine sonstige Rechnung statt der geschuldeten E-Rechnung ist keine Ordnungswidrigkeit nach § 26a UStG (Rn. 28); der Vorsteuerabzug des Empfängers kann trotzdem leiden, deshalb nicht darauf bauen.",
    ],
    achtung: [
      "Ob BHBs Korrektur (create_invoice_correction oder negativer Betrag bei e_invoice: true) in der E-Rechnung den Rechnungstyp für eine Berichtigung setzt, ist nicht geprüft. Bei Pflicht zur E-Rechnung die Korrektur nach dem Erstellen in BHB ansehen.",
      "Den Vorjahresumsatz (800.000-€-Grenze für 2027) liefert die API nicht; im Zweifel den Nutzer fragen oder den Steuerberater.",
    ],
    konnektor: [
      "create_invoice (draft, e_invoice: true für ZUGFeRD/XRechnung mit e_invoice_id = Käuferreferenz/Leitweg-ID, negativer Betrag = Korrektur, recurring_*), create_invoice_correction (volle Korrektur einer Ausgangsrechnung); payment_reference nur für Amazon-Bestell-ID, PayPal- und Stripe-Transaktions-ID.",
    ],
  },
  {
    id: "wiederkehrende_rechnungen",
    titel: "Wiederkehrende Rechnungen (Serienrechnungen): was die API kann und was nicht",
    quelle: "Übergabe des Teams (Konnektor-Beobachtung am Livekonto, kein BHB-Artikel) und API-Spezifikation 1.9.1",
    regeln: [
      "Die API-Spezifikation kennt nur recurring_interval (weekly, monthly, quarterly, yearly) und recurring_date_next. Die Oberfläche hat zusätzlich 'Letzte Rechnung'; create_invoice nimmt sie als recurring_date_end an (nicht in der Spezifikation, am 29.10.2026 mit einem Testplan belegt: der Plan zeigte 'Letzte Rechnung'). Nicht belegt: ob eine Rechnung genau am Enddatum noch entsteht, und das Verhalten bei Entwürfen. E-Rechnungen (create_invoice mit e_invoice: true) gehen als Plan genauso, mit recurring_date_end (Test 30.10.2026: die Testrechnung entstand als ZUGFeRD und als wiederkehrende Rechnung, Plan mit Nächster und Letzter Rechnung am 31.10.). Den Folgelauf als E-Rechnung hat der Nutzer erwartet, der Konnektor hat ihn nicht beobachtet.",
      "Es gibt keinen Stopp, keine Pause und keine Liste der Pläne per API; die ID eines Plans liefert die API nicht.",
      "Die erste Rechnung entsteht sofort und endgültig (Nummer aus dem Nummernkreis), die nächste zum recurring_date_next. Ein Entwurf (draft) unterstützt keine Wiederholung.",
      "Ein ungültiges recurring_date_end ergab HTTP 500, nachdem BHB die Rechnung schon angelegt hatte (ohne Plan). Der Konnektor prüft das Datum deshalb vorab. Nach einem Fehler bei einer Wiederholungsrechnung mit list_receipts prüfen, ob die Rechnung entstanden ist, und nicht blind wiederholen.",
      "Ohne Enddatum läuft der Plan, bis ihn der Nutzer in der BHB-Oberfläche unter 'Wiederkehrende Rechnungen' stoppt. Kein Tool kann das; Plan nicht selbst per Browser suchen oder stoppen, sondern den Nutzer bitten.",
      "Eine Korrektur (create_invoice_correction) storniert nur die bereits erzeugte Rechnung, nicht den Plan, und verbraucht eine weitere Nummer.",
      "Je Lauf neu gesetzt: Rechnungsdatum und Fälligkeit (due_days ab dem neuen Rechnungsdatum). Nicht fortgeschrieben: date_of_supply bleibt der Wert der ersten Rechnung, und correspondence, payment_conditions, final_provisions und item_description werden wörtlich wiederholt (Test am 29./30.10.2026 mit einem Plan: Lauf am 30.10. trug Rechnungsdatum 30.10., Leistungsdatum weiter 29.10.). Platzhalter ([Monat], %MONAT%, {{monat}}, {Monat}, $monat$, #monat#) wurden nicht ersetzt; ob BHB andere Schreibweisen kennt, ist nicht belegt.",
      "Folge: Bei wechselndem Leistungszeitraum oder Einzugsdatum je Rechnung keinen Plan nehmen, sondern jede Rechnung einzeln mit create_invoice anlegen. date_of_supply bei einem Plan nur setzen, wenn der Wert für alle Läufe stimmt.",
      "Kein Versand: email wird gespeichert, aber weder die erste Rechnung noch ein Plan-Lauf wurde versendet (Test 29./30.10.2026, Mail kam nicht an, die Oberfläche zeigte keinen Versand; die Spec hat keinen Versand-Endpunkt). Die Wiki-Seite von BHB nennt automatischen Versand, bestätigt hat es sich nicht. Versand nur in der Oberfläche; email leer lassen, solange der Nutzer nichts anderes verlangt.",
    ],
    ablauf: [
      "1. create_invoice mit dry_run: true und recurring_date_end: zeigt alle Termine bis zum Enddatum und die Summe, legt nichts an.",
      "2. Plan dem Nutzer zeigen und ausdrücklich freigeben lassen.",
      "3. Erst dann create_invoice mit confirm_creates_first_invoice: true und recurring_date_end (ohne Enddatum zusätzlich allow_open_ended: true).",
      "4. Dem Nutzer Rechnungsnummer, Intervall, 'Nächste Rechnung' und 'Letzte Rechnung' nennen und ihn bitten, den Plan unter 'Wiederkehrende Rechnungen' zu kontrollieren; per API lässt sich das nicht prüfen.",
    ],
    konnektor: [
      "create_invoice (auch mit e_invoice: true) bricht mit recurring_interval ohne confirm_creates_first_invoice ab, ohne BHB aufzurufen; ohne recurring_date_end zusätzlich ohne allow_open_ended. Die Rechnungsnummern nennt die API vorab nicht.",
    ],
  },
  {
    id: "kostenstellen",
    titel: "Kostenstellen und Projektverwaltung",
    quelle: "Projektverwaltung und Kostenstellen (11445076569885)",
    regeln: [
      "Die Projektverwaltung ist in die Kostenstellen integriert: eine Kostenstelle plus ein Freitextfeld für den Projektnamen. Aktivieren unter Einstellungen, Kostenstellen / Projektverwaltung, 'Kostenstellen nutzen'. Die Kostenstelle wird mit dem Buchungsvorschlag gespeichert und beim nächsten gleichen Geschäftsvorfall mit vorgeschlagen.",
      "Auswertung über den CSV-Export von BWA oder EÜR mit 'Nach Kostenstellen aufschlüsseln'; die Zuordnung steht auch im Export der Buchungssätze und Belege.",
      "SKR42 (Vereine): die Projektverwaltung ist aktiv, voreingestellt 1 Ideeller Bereich, 2 Vermögensverwaltung, 3 Zweckbetrieb, 4 Wirtschaftlicher Geschäftsbetrieb, 9 Sammelposten.",
      "Kostenstelle 2: Freitextfeld (Standort, Produkt, Dienstleistung), nach Aktivierung der Kostenstellen separat einschaltbar; wirkt im DATEV-Export, nicht in BWA/EÜR. In der Oberfläche nur ab 1.440 Pixel Breite sichtbar.",
    ],
    konnektor: ["list_cost_locations, manage_cost_location; Splitfelder cost_location und cost_location_two bei den Buchungstools."],
  },
  {
    id: "paket_und_limits",
    titel: "Paket, Belegkontingent und API-Zugang",
    quelle: "Einen Paketwechsel durchführen (11441670785949); Zusätzliche Belege buchen (11441898777757); Einrichtung der API-Schnittstelle (11468075328797); Übersicht: Einzelne Rechte der Standard Nutzerrollen (13110056377245)",
    regeln: [
      "Belegkontingent: 500 Belege pro Monat in allen Paketen, 1.000 bei E-Commerce Premium. Ein genutztes Kontingent erholt sich durch Löschen nicht (gelöschte Belege bleiben aus GoBD-Gründen). Zusätzliche Belege einmalig (30 Tage gültig) oder dauerhaft als Add-on in den Tarifinformationen. Ist das Limit erreicht, schlagen Uploads fehl.",
      "Pakete (Stand des Artikels): Light, Smart, Premium, Vereine, E-Commerce Smart, E-Commerce Premium; die Paketübersicht nennt 'API-Client' ausdrücklich bei E-Commerce Premium. Ob die API in den anderen Paketen freigeschaltet ist, geht aus dem Artikel nicht hervor: im Zweifel Tarifinformationen oder Support prüfen.",
      "API-Zugang einrichten: Einstellungen, 'Schnittstellen und API-Zugang' aktivieren (API Client, API Secret, API Key); das Recht 'Belegübertragung / Schnittstellen / API-Zugang' haben Admin, Steuerberater und Standardnutzer. Die Zahlungs-Abschnitte am Beleg brauchen das Privileg 'Alle Konten'.",
      "Upgrade wirkt sofort (Differenz sofort berechnet), Downgrade zum Ende des Abrechnungszeitraums; Monat- zu Jahresplan ist ein Upgrade. Die API ist auf 100 Anfragen pro Minute und Kunde begrenzt.",
    ],
    konnektor: ["Der Fehler 4 'customer not found or insufficient privileges' kann auf fehlende Rechte (Rolle, 'Alle Konten') oder einen nicht freigeschalteten API-Zugang hindeuten."],
  },
  {
    id: "bilanz_integritaet",
    titel: "Bilanz-Integritätsprobleme und Saldovorträge",
    quelle: "Bilanz: Integritätsprobleme beheben (11431862574109)",
    regeln: [
      "Integritätsprobleme heißen: Aktiv- und Passivseite der Bilanz stimmen nicht überein. Häufigste Ursache sind fehlende oder unvollständige EB-Werte oder fehlende Saldovorträge.",
      "Erstes Jahr mit BuchhaltungsButler: alle Eröffnungsbilanzwerte über das Konto Saldenvorträge Sachkonten (9000) erfassen (SuSa des Steuerberaters zum 01.01.). Der Saldo aller Buchungen auf 9000 muss in Summe 0 ergeben (jede Aktivseite braucht ihre Passivseite, z. B. Kassenbestand gegen Bankdarlehen oder Gewinnvortrag).",
      "Folgejahre: EB-Werte werden automatisch berechnet (Erlös- und Aufwandskonten werden genullt, Bilanzkonten fortgeschrieben). Manuell vorzutragen sind der Saldo der Umsatz- und Vorsteuerkonten (auf Umsatzsteuer Vorjahr 1790 | 3841) und der Gewinn-/Verlustvortrag (z. B. Gewinnvortrag 860 | 2970), sonst fehlt der Jahresüberschuss auf der Passivseite.",
      "Praxistipp: die SuSa des Steuerberaters zum 01.01. mit der von BuchhaltungsButler abgleichen und Differenzen gegen 9000 einbuchen. Stimmen alle Salden und nullt sich nur 9000 nicht, ist die Bilanz dennoch korrekt und man kann damit weiterarbeiten.",
    ],
    konnektor: ["add_free_postings gegen 9000 (vat 0_none), Saldo per get_account_ledger oder create_report (sums) prüfen; Details zu den Vorträgen in der Beschreibung von add_free_postings."],
  },
  {
    id: "zahlungen_probleme",
    titel: "Doppelte, fehlende und unvollständige Zahlungen",
    quelle: "Import von doppelten Zahlungen (11423965528605); Es fehlen vereinzelte Zahlungen (11423365749149); Die Zahlungsinformationen sind unvollständig (11423251653149); Kontoauszüge manuell importieren (11448205191197); Zahlungskonten über Kontostand berechnen plausibilisieren (11474253173021)",
    regeln: [
      "Doppelte Zahlungen entstehen typisch, wenn das Konto erneut verbunden wurde, ohne das richtige 'Importiere ab'-Datum zu setzen, oder wenn Daten per CSV importiert wurden, obwohl das Konto angebunden ist. Sicher doppelte Zahlungen lassen sich einzeln oder gesammelt löschen (Oberfläche); Bankabruf läuft über finAPI oder Qwist, Scraping kann nicht zu 100 % richtig sein: der Abgleich mit dem Kontoauszug bleibt geboten.",
      "Fehlende Zahlungen: gelöschte Zahlungen werden NICHT erneut abgerufen. Sie lassen sich als manuelle Zahlung oder per CSV wieder anlegen. Fehlen die Zahlungen der letzten Tage, liegt eher ein Abrufproblem vor.",
      "Unvollständige Zahlungen (nur Datum und Betrag, ohne Gegenpartei und Verwendungszweck) sind ein Fall für den Support. Für Support-Fälle zur Bankanbindung (Kategorie 'Frage zur Bankenanbindung') braucht BuchhaltungsButler: System-E-Mail des Accounts, Schnittstelle (finAPI/Qwist), Bank mit BIC, letzte 4 Ziffern der IBAN, betroffenen Zeitraum, Screenshots.",
      "Abgleich: Kontostand berechnen (Abschluss) zum Stichtag mit dem Online-Banking vergleichen; bei größeren Abweichungen auch den Anfangsbestand prüfen.",
      "CSV-Import von Kontoauszügen: Pflichtfelder Empfänger/Zahlungspflichtiger, Betrag (eine Spalte, Ausgänge negativ; 0,00 € entfernen), Buchungsdatum TT.MM.JJJJ. Optional IBAN, BIC, Institut, Wertstellung, Währung (bei Fremdwährung nötig), Verwendungszweck (höchstens 500 Zeichen, für das Matching empfohlen), Auftragsart, Buchungstext, Zahlungsreferenz (für PayPal/Amazon/eBay nötig).",
    ],
    konnektor: [
      "calculate_account_balance mit statement_balance; create_transactions prüft Betrag ungleich 0 und Verwendungszweck bis 500 Zeichen vorab; auf angebundenen Konten keine Zahlungen von Hand anlegen.",
    ],
  },
  {
    id: "controlling_artefakt",
    titel: "Controlling-Artefakt: Standardumfang je Firma",
    quelle: "Übergabe des Nutzers (Vorgabe für Controlling-Artefakte, 31.10.2026; aufgebaut an einem EÜR- und einem Bilanzierer-Livekonto)",
    regeln: [
      "Ein Controlling-Artefakt hat immer diese Reiter: Ergebnis, Kosten und Erträge, Liquidität, Banken, Steuern; bei Bilanzierern (Kapital- oder Debitoren-/Kreditorenkonten) zusätzlich Stabilität. Wer nur nach Profitabilität oder Liquidität fragt, bekommt trotzdem den vollen Umfang, außer er schränkt ihn ausdrücklich ein.",
      "Quellen: get_controlling (Zeitraum gegen Vergleichszeitraum, mit Zeitreihe, Kontenblättern und Kapitalrentabilität; year_comparison für Kosten im Fokus), get_liquidity (Stichtag), get_stability (nur Bilanzierer; bricht bei EÜR ab), get_bank_overview (Stichtag, Umsätze ab 1.1.), get_tax_position (Stichtag, mit Rechtsform und Hebesatz).",
      "Rechtsform und Gewerbesteuer-Hebesatz stehen nicht in der API (BHB: Unternehmensdaten): den Nutzer fragen oder aus einer früheren Angabe für dieselbe Firma nehmen. Ohne beide fehlt die Steuerschätzung; der Reiter Steuern zeigt dann nur Umsatzsteuer, Steuerkonten und offene Belege von Steuerbehörden.",
      "Steuern je Rechtsform: Einzelunternehmen und Personengesellschaften mit Gewerbesteuer (Freibetrag) und Einkommensteuer, Kapitalgesellschaften (GmbH, UG) mit Gewerbesteuer ohne Freibetrag, Körperschaftsteuer und Soli; Spalten ohne Wert ausblenden. Die Annahmen der Schätzung gehören sichtbar auf den Reiter, mit Hinweis, dass sie keine Steuererklärung ersetzt und Verlustvorträge fehlen.",
      "Bei Bilanzierern die offenen Belege mit dem Kennzeichen gebucht aus get_liquidity zeigen und benennen, was ohne Buchung in Forderungen und Verbindlichkeiten fehlt; die Kennzahlen sind die Salden der Personenkonten, die Liste die als offen markierten Belege.",
      "Jede Kennzahl mit Erklärung (erklaerungen der Tools) und Abkürzungen ausgeschrieben; ein Wert, der fehlt, als Strich, nicht als 0. Wo BHB sichtbar anders rechnet oder ein Wert vom Dashboard abweicht, den Unterschied auf der Seite nennen.",
      "Gestaltung (aus dem Vergleich mit BHBs Dashboards): je Reiter oben ein Satz mit der Kernaussage und ein Streifen mit den Kennzahlen und ihrer Veränderung; eine Datenfarbe, Grün und Rot nur für gut und schlecht; Kostenarten als Rangliste mit Balken statt Torte, mit Konten und Buchungen zum Aufklappen; Umsatzerlöse je Monat als eigenes Diagramm; im Cashflow-Diagramm eine Linie für den Saldo aus Ein- und Auszahlungen; Tachos mit BHBs Skalen und Grenzen (Kapitalrentabilität ±100 %, zweifelhafte Forderungen 33/66 %).",
      "Wo eine Kennzahl einen Handlungsbedarf zeigt (Quick Ratio unter 1, Bilanzregel nicht erfüllt, nicht gedeckter Fehlbetrag), einen Satz dazu, was hilft, passend zur Lage; bei Überschuldungsfragen auf Steuerberater und gegebenenfalls Anwalt verweisen, keine Rechtsberatung. Kleinbeträge auf Achsen mit Nachkommastellen (nie '-0'), Posten mit 0 in Legenden ohne Farbe.",
      "Die Daten sind ein fester Stand mit Datum, keine Live-Abfragen: jede Abfrage legt in BHB Berichte an und ersetzt die vorigen. Für neue Zahlen die Tools erneut aufrufen und die Datensätze ersetzen.",
      "Das Artefakt enthält Namen von Kunden und Lieferanten und ist privat, bis der Nutzer es teilt; vor dem Teilen darauf hinweisen.",
    ],
    ablauf: [
      "1. Zeitraum, Vergleichszeitraum und Stichtag klären (Standard: letztes abgeschlossenes Quartal gegen das davor, Stichtag heute).",
      "2. Rechtsform und Hebesatz klären (für get_tax_position). Gesetzlicher Mindesthebesatz 200 % bis 2026, 280 % ab Erhebungszeitraum 2027 (§ 16 Abs. 4 Satz 2 GewStG); get_tax_position rechnet nie mit weniger.",
      "3. Tools nacheinander aufrufen (sie erzeugen Berichte in BHB, nie parallel): get_controlling, get_liquidity, get_stability (wenn Bilanzierer), get_bank_overview, get_tax_position.",
      "4. Summenkontrollen: Summe der Buchungen je Konto gleich Kontobetrag der BWA; Umsatzerlöse und Gesamtergebnis zwischen Ergebnis- und Steuerreiter für denselben Zeitraum gleich.",
      "5. Artefakt mit allen Reitern bauen, dem Nutzer Stand, Annahmen und offene Punkte nennen.",
    ],
  },
  {
    id: "abschluss_cockpit",
    titel: "Abschluss-Cockpit: Monatsabschluss-Checkliste abarbeiten oder als Artefakt bereitstellen",
    quelle: "Abschluss-Cockpit von BuchhaltungsButler (Beta, Menü 'Abschluss-Cockpit', gelesen am 14.11.2026 an einem EÜR-Livekonto und am 24.12.2026 an einem Testkonto mit Debitoren/Kreditoren) und Hilfeartikel 'Monatsabschluss-Checkliste (Beta)' (38676182512029)",
    regeln: [
      "Das Cockpit hat zwei Fassungen: ohne Debitoren/Kreditoren 11 Abschnitte mit 54 Aufgaben, mit ihnen 12 Abschnitte mit 60 Aufgaben (statt Belegerfassung je ein Abschnitt für Kunden und Lieferanten, Kennungen C und B statt X). get_closing_checklist wählt nach der Hausregel debitoren_kreditoren; zeigt das Cockpit des Nutzers die andere Fassung, checklist setzen. Die Fassung ohne Debitoren/Kreditoren (Vorbereitung: Belege und Daten, Banken, Belegerfassung; Buchhaltung: Zahlungen; Erweiterte Buchhaltung: Lohn, Anlagen, Bestand und EU-Waren, Forderungen, Abgrenzung; Abschluss: Finale Abstimmung, Monatsabschluss und steuerliche Meldung). Alle sind standardmäßig aktiv; ausgeblendet wird in den Einstellungen des Cockpits, global je Firma. get_closing_checklist bildet sie mit denselben Kennungen ab.",
      "Das Cockpit hat keine API. Abhaken, Speichern je Abschnitt, Monat abschließen und Wiedereröffnen laufen über Endpunkte der Weboberfläche, die nur mit einer Browser-Sitzung antworten. Ein Haken im Cockpit ist ein Vermerk des Menschen, kein Prüfergebnis; 'Monat abschließen' schließt nur die Checkliste und schreibt keine Buchungen fest. Claude hakt dort nichts ab, außer der Nutzer verlangt es ausdrücklich und eine Browser-Sitzung steht; dann nur Aufgaben, die get_closing_checklist als geprueft_ok oder vom Nutzer bestätigt ausweist.",
      "Prüfbar sind Duplikate (A3), ungebuchte Zahlungen (D1), Kontostand gegen Kontoauszug (E2, J0), Geldtransit und Interimskonto (J4) und der Festschreibestand (I2-5). Hinweise zum Klären (zu_klaeren, sperren das Festschreiben nicht) liefern A2 (Zahlungen ohne Beleg), C6, B7 und H0 (überfällige Rechnungen), C7 (Anzahlungen), F4 (Lohnverrechnung), X5 und B5 (Doppelbuchungen), I2-4 (direkt gebuchte Vorsteuer) und I2-2 (USt-IdNrn. für die ZM). keine_daten heißt: nichts zu prüfen, womöglich fehlt der Import; das ist nie erledigt, und confirm_empty_month nur nach Aussage des Nutzers setzen. Alles andere ist offen (nur der Nutzer kann es beurteilen) oder nur in der Oberfläche möglich (Abruf der Schnittstellen, Matching, Festschreiben, USt-Voranmeldung, ZM). Festschreiben, Übermittlung der USt-Voranmeldung und der ZM und das Abschließen des Monats macht immer der Nutzer.",
      "Ehrliche Aussage am Ende: 'Alle prüfbaren Punkte grün, diese Punkte bleiben bei dir'. Nie 'sicher' oder 'kann übermittelt werden': bereit_fuer_festschreibung true ist keine Freigabe der Steuerübermittlung, die Prüfungen sind eine Näherung (gebucht wird aus den Buchungen abgeleitet) und ersetzen nicht den Steuerberater.",
      "EÜR ohne Debitoren/Kreditoren (Hausregel debitoren_kreditoren aus): Forderungen (Abschnitt 8), Abgrenzung (9) und Bestand (K1) sind nicht_zutreffend; Belege ohne Buchung sind Information, es zählt die Zahlung. Lohn, Anlagen, EU-Waren, ZM und OSS hängen davon ab, was die Firma hat: den Nutzer fragen (conditions) oder die im Cockpit ausgeblendeten Aufgaben abfragen (hidden_tasks).",
      "Vor dem Start fragen: 'Soll ich die Checkliste selbst abarbeiten und dir berichten, oder zusätzlich als Artefakt bereitstellen?' Selbst abarbeiten heißt: get_closing_checklist aufrufen, Auffälligkeiten mit den genannten Werkzeugen klären (Buchen nur nach Rückfrage), am Ende berichten. Mit Artefakt: zusätzlich eine Seite bauen (Abschnitte als aufklappbare Gruppen mit Zähler x/y, je Aufgabe Status-Chip und Hinweis, Tabelle der Konten mit berechnetem Stand, Auszugssaldo und Differenz, oben ein Streifen 'bereit für Festschreibung: ja/nein' mit den Gründen und der Liste nur_nutzer). Das Artefakt enthält Kunden- und Lieferantennamen und ist privat, bis der Nutzer es teilt; ein fester Stand mit Datum, kein Live-Abruf.",
    ],
    ablauf: [
      "1. Zeitraum (Monat) und Stichtag klären; Rückfrage 'selbst abarbeiten oder zusätzlich Artefakt?'.",
      "2. Hausregel prüfen (get_policy); ist debitoren_kreditoren nicht gesetzt, den Nutzer fragen und nur nach seiner Aussage mit set_policy setzen.",
      "3. Kontoauszugssalden zum Stichtag je Konto beim Nutzer erfragen (E1); ohne sie gibt es kein Urteil zu E2 und J0. Vorher prüfen lassen, ob alle Konten abgerufen sind (A4 nur in der Oberfläche; ein Konto ohne frischen Abruf verfälscht D1 und E2).",
      "4. get_closing_checklist mit date_from, date_to, balance_from (Wirtschaftsjahresbeginn), statement_balances und conditions aufrufen.",
      "5. Auffällige Aufgaben klären (Werkzeug steht je Aufgabe), danach den Aufruf wiederholen, bis nichts mehr auffällt oder der Nutzer entscheidet.",
      "6. Bericht: je Abschnitt geprüft, auffällig, offen; Liste vom_nutzer_zu_bestaetigen und nur_nutzer. Festschreiben, USt-VA und ZM dem Nutzer überlassen.",
    ],
    konnektor: [
      "get_closing_checklist (liest nur) liefert Status je Aufgabe; check_month_end bleibt die Grundlage der automatischen Prüfungen.",
    ],
  },
];

const BOOKING_TOPICS = BOOKING_GUIDE.map((e) => e.id) as [string, ...string[]];

export function findBookingGuide(topic: string): BookingGuideEntry | undefined {
  return BOOKING_GUIDE.find((e) => e.id === topic);
}

export function createBookingGuideTools(): [ToolDef] {
  const getBookingGuide = defineTool({
    name: "get_booking_guide",
    description:
      "Kontierungshilfe für buchhalterische Sonderfälle in BuchhaltungsButler, aus dessen Wissensdatenbank (kein API-Aufruf, " +
      "keine Steuerberatung): Regeln, Konten (SKR03 | SKR04), Beispielbuchungen und Fallstricke. Ohne topic kommt die " +
      "Themenliste, mit topic der volle Eintrag. Vor dem Buchen aufrufen bei: Abschreibung, Rechnungsabgrenzung (rap), Auslagen/" +
      "Privateinlagen, Ist-Versteuerer mit Debitoren, Differenzbesteuerung, Amazon, 5,5 %/10,7 %, Gutschrift verrechnen, " +
      "Skonto, Dreiecksgeschäft, EU-Neufahrzeug, Geldtransit (Kasse/Bank/PayPal/Kreditkarte), Prepaid-Guthaben, Lohn, " +
      "Mehrwertsteuersenkung 2020, Storno/Rücklastschrift, Trinkgeld, Split/Saldierung, OSS, Umsatzsteuer in anderem Land, " +
      "Fremdwährung, Investitionsabzugsbetrag, PayPal-Cashback (paypal_cashback), Kleinunternehmer nach § 19 UStG (kleinunternehmer), Photovoltaikanlage mit Steuerbefreiung und Nullsteuersatz (photovoltaik). Die Steuerschlüssel (vat: 19_pre, 19_vat, 0_none, ...) sind kein Thema, sondern stehen am Parameter vat der add_*_postings-Tools. Außerdem Verfahren und Best Practices: erste_schritte (Bilanzierer vs. EÜR), wechsel_zu_bhb (Typen A-E, Anfangsbestände, Lexware-Export), monatsabschluss (siehe check_month_end), automatisierungsregeln, bedienung_shortcuts, buchungsvormerkung_eur, ausgangsrechnung_kasse. Weitere Verfahren und Regeln: festgeschriebene_loeschen, belege_upload_matching, eigenbeleg, debitoren_kreditoren_logik, ust_va_zm, auswertungen, konten_einrichtung, einstellungen_aendern, rechnungen_erstellen, wiederkehrende_rechnungen, kostenstellen, paket_und_limits, bilanz_integritaet, zahlungen_probleme. Anlagevermögen erfassen: anlagen_browser (Ablauf in der Weboberfläche, kein API-Weg). Belege prüfen und Belegdaten korrigieren: belegpruefung (nur Weboberfläche, kein API-Weg). Jeder Eintrag ist vor dem Buchen mit dem Steuerberater abzustimmen, wenn der " +
      "Fall nicht eindeutig ist; Kontonummern ohne SKR04-Angabe per list_posting_accounts nachschlagen.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: {
      topic: z.enum(BOOKING_TOPICS).optional().describe("Thema-ID; ohne Angabe wird die Themenliste geliefert."),
    },
    async handler(args) {
      if (args.topic === undefined) {
        return ok({ themen: BOOKING_GUIDE.map((e) => ({ topic: e.id, titel: e.titel })) });
      }
      const entry = findBookingGuide(args.topic);
      if (!entry) throw new Error(`Unbekanntes Thema "${args.topic}".`);
      return ok(entry);
    },
  });
  return [getBookingGuide];
}
