package eval

// Sentence templates per language (07 section 2): an email, an HR letter, a support ticket, an invoice line and
// a chat message. {KW} is replaced by a context keyword of the spec (or a neutral word) and {V} by the value.
// The templates hold no digits and no names, so the only thing in them that can match a rule is the value.

type tmpl struct{ Kind, Text string }

// templates by language code. Countries with a country pack use their own language; every other country
// uses "en".
var templates = map[string][]tmpl{
	"en": {
		{"email", "Hello team, please find the signed contract attached. For the file I used {KW} {V} as agreed. Best regards"},
		{"hr-letter", "Dear colleague, to complete your employment record we need the following: {KW}: {V}. Please confirm that it is correct. Kind regards, Human Resources"},
		{"ticket", "Ticket opened by the customer: the account lookup fails for {KW} {V}, the error appears after login. Please investigate."},
		{"invoice", "Invoice line, consulting services for the quarter, customer {KW} {V}, payment due within thirty days."},
		{"chat", "hi, can you check {KW} {V} for me? thanks"},
	},
	"de": {
		{"email", "Guten Tag, anbei finden Sie den unterschriebenen Vertrag. In der Akte habe ich {KW} {V} wie besprochen eingetragen. Mit freundlichen Grüßen"},
		{"hr-letter", "Sehr geehrte Kollegin, sehr geehrter Kollege, zur Vervollständigung Ihrer Personalakte benötigen wir folgende Angabe: {KW}: {V}. Bitte bestätigen Sie die Richtigkeit. Freundliche Grüße, Personalabteilung"},
		{"ticket", "Ticket vom Kunden: Die Kontosuche schlägt fehl für {KW} {V}, der Fehler tritt nach der Anmeldung auf. Bitte prüfen."},
		{"invoice", "Rechnungsposition, Beratungsleistung für das Quartal, Kunde {KW} {V}, zahlbar innerhalb von dreißig Tagen."},
		{"chat", "hallo, kannst du bitte {KW} {V} für mich prüfen? danke"},
	},
	"fr": {
		{"email", "Bonjour, vous trouverez ci-joint le contrat signé. Dans le dossier, j'ai noté {KW} {V} comme convenu. Cordialement"},
		{"hr-letter", "Madame, Monsieur, pour compléter votre dossier du personnel nous avons besoin de l'information suivante : {KW} : {V}. Merci de confirmer son exactitude. Cordialement, service des ressources humaines"},
		{"ticket", "Ticket du client : la recherche du compte échoue pour {KW} {V}, l'erreur apparaît après la connexion. Merci de vérifier."},
		{"invoice", "Ligne de facture, prestation de conseil pour le trimestre, client {KW} {V}, paiement sous trente jours."},
		{"chat", "salut, tu peux vérifier {KW} {V} pour moi ? merci"},
	},
	"nl": {
		{"email", "Goedendag, hierbij het ondertekende contract. In het dossier heb ik {KW} {V} genoteerd zoals afgesproken. Met vriendelijke groet"},
		{"hr-letter", "Beste collega, om uw personeelsdossier compleet te maken hebben wij de volgende gegevens nodig: {KW}: {V}. Wilt u bevestigen dat dit klopt? Met vriendelijke groet, afdeling personeelszaken"},
		{"ticket", "Ticket van de klant: het zoeken van het account mislukt voor {KW} {V}, de fout verschijnt na het inloggen. Graag onderzoeken."},
		{"invoice", "Factuurregel, adviesdiensten over het kwartaal, klant {KW} {V}, betaling binnen dertig dagen."},
		{"chat", "hoi, kun je {KW} {V} even voor me controleren? bedankt"},
	},
	"es": {
		{"email", "Buenos días, adjunto el contrato firmado. En el expediente he anotado {KW} {V} tal como acordamos. Un saludo cordial"},
		{"hr-letter", "Estimado compañero, para completar su expediente de personal necesitamos el siguiente dato: {KW}: {V}. Por favor confirme que es correcto. Atentamente, departamento de recursos humanos"},
		{"ticket", "Incidencia del cliente: la búsqueda de la cuenta falla para {KW} {V}, el error aparece tras iniciar sesión. Por favor, revisar."},
		{"invoice", "Línea de factura, servicios de consultoría del trimestre, cliente {KW} {V}, pago en un plazo de treinta días."},
		{"chat", "hola, ¿puedes revisar {KW} {V} por mí? gracias"},
	},
	"it": {
		{"email", "Buongiorno, in allegato il contratto firmato. Nella pratica ho annotato {KW} {V} come concordato. Cordiali saluti"},
		{"hr-letter", "Gentile collega, per completare il suo fascicolo del personale ci serve il seguente dato: {KW}: {V}. La preghiamo di confermare che è corretto. Cordiali saluti, ufficio risorse umane"},
		{"ticket", "Segnalazione del cliente: la ricerca dell'account non riesce per {KW} {V}, l'errore compare dopo l'accesso. Si prega di verificare."},
		{"invoice", "Riga di fattura, consulenza per il trimestre, cliente {KW} {V}, pagamento entro trenta giorni."},
		{"chat", "ciao, puoi controllare {KW} {V} per me? grazie"},
	},
	"pl": {
		{"email", "Dzień dobry, w załączniku przesyłam podpisaną umowę. W aktach zapisałem {KW} {V} zgodnie z ustaleniami. Pozdrawiam"},
		{"hr-letter", "Szanowni Państwo, aby uzupełnić akta osobowe potrzebujemy następującej informacji: {KW}: {V}. Prosimy o potwierdzenie poprawności. Z poważaniem, dział kadr"},
		{"ticket", "Zgłoszenie klienta: wyszukiwanie konta kończy się błędem dla {KW} {V}, błąd pojawia się po zalogowaniu. Prosimy o sprawdzenie."},
		{"invoice", "Pozycja faktury, usługi doradcze za kwartał, klient {KW} {V}, płatność w ciągu trzydziestu dni."},
		{"chat", "cześć, możesz sprawdzić {KW} {V} dla mnie? dzięki"},
	},
	"sv": {
		{"email", "Hej, bifogat finns det undertecknade avtalet. I akten har jag antecknat {KW} {V} enligt överenskommelse. Vänliga hälsningar"},
		{"hr-letter", "Hej kollega, för att komplettera din personalakt behöver vi följande uppgift: {KW}: {V}. Bekräfta gärna att den stämmer. Vänliga hälsningar, personalavdelningen"},
		{"ticket", "Ärende från kund: kontosökningen misslyckas för {KW} {V}, felet visas efter inloggning. Vänligen undersök."},
		{"invoice", "Fakturarad, konsulttjänster för kvartalet, kund {KW} {V}, betalning inom trettio dagar."},
		{"chat", "hej, kan du kolla {KW} {V} åt mig? tack"},
	},
	"fi": {
		{"email", "Hei, liitteenä on allekirjoitettu sopimus. Asiakirjoihin olen merkinnyt {KW} {V} sovitusti. Ystävällisin terveisin"},
		{"hr-letter", "Hyvä työkaveri, henkilöstötietojesi täydentämiseksi tarvitsemme seuraavan tiedon: {KW}: {V}. Vahvistathan, että se on oikein. Ystävällisin terveisin, henkilöstöhallinto"},
		{"ticket", "Asiakkaan tiketti: tilin haku epäonnistuu kohteelle {KW} {V}, virhe tulee kirjautumisen jälkeen. Tutkikaa asia."},
		{"invoice", "Laskurivi, konsultointipalvelut neljännekseltä, asiakas {KW} {V}, maksu kolmenkymmenen päivän kuluessa."},
		{"chat", "moi, voitko tarkistaa {KW} {V} puolestani? kiitos"},
	},
}

// neutral is the word that replaces {KW} where a high-confidence positive carries no keyword.
var neutral = map[string]string{
	"en": "ref", "de": "Nr.", "fr": "réf.", "nl": "nr.", "es": "ref.", "it": "rif.", "pl": "nr", "sv": "ref.", "fi": "viite",
}

// countryLang is the template language of a country (lower-case code); countries not listed use English.
var countryLang = map[string]string{
	"de": "de", "fr": "fr", "nl": "nl", "es": "es", "it": "it", "pl": "pl", "se": "sv", "fi": "fi",
}

func langOf(country string) string {
	if l, ok := countryLang[country]; ok {
		return l
	}
	return "en"
}
