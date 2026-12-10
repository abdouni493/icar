# Guide : connecter WhatsApp à l'application (Paramètres → WhatsApp)

Ce guide permet d'activer l'envoi automatique des contrats, factures et autres
documents aux clients par WhatsApp. Comptez environ 30 à 60 minutes la première fois.

---

## Avant de commencer : ce qu'il vous faut

1. **Un numéro de téléphone dédié** à l'agence, qui peut recevoir un SMS ou un appel.
   - ⚠️ Ce numéro **ne doit pas être utilisé dans l'application WhatsApp ou WhatsApp Business du téléphone**.
     S'il l'est, supprimez d'abord le compte WhatsApp de ce numéro (WhatsApp → Paramètres → Compte → Supprimer mon compte).
2. **Un compte Facebook** personnel (celui du gérant).
3. Un ordinateur avec un navigateur (Chrome conseillé).

> 💡 Sans configuration, l'application fonctionne déjà en mode **manuel gratuit** :
> le bouton WhatsApp ouvre une conversation et vous envoyez le document vous-même.
> Ce guide sert uniquement à l'envoi **automatique**.

---

## Étape 1 — Créer le portefeuille business (Business portfolio)

> Meta appelle désormais le « compte Business » un **portefeuille business**
> (en anglais : **Business portfolio**). C'est la même chose.

1. Ouvrez **https://business.facebook.com** et connectez-vous avec votre compte Facebook.
2. Cliquez sur **Create a business portfolio** (« Créer un portefeuille business »).
3. Remplissez :
   - **Business portfolio name** : le nom de l'agence (tel qu'il apparaîtra aux clients).
   - **First name / Last name** : votre prénom et nom.
   - **Business email** : l'e-mail professionnel de l'agence.
4. Cliquez sur **Create** (ou **Submit**).
5. Ouvrez l'e-mail reçu de Meta et cliquez sur **Confirm now** pour valider l'adresse.
6. (Facultatif) Dans **Paramètres → Infos sur l'entreprise**, complétez l'adresse, le site web et le téléphone de l'agence.

## Étape 2 — Créer l'application WhatsApp

1. Ouvrez **https://developers.facebook.com** → bouton **Mes apps** (en haut à droite) → **Créer une app**.
2. Cas d'utilisation : choisissez **Autre**, puis type d'app **Entreprise (Business)** → **Suivant**.
3. Donnez un nom à l'app (ex. « Agence Location WhatsApp »), sélectionnez le portefeuille business (Business portfolio) créé à l'étape 1 → **Créer l'app**.
4. Sur la page de l'app, trouvez le produit **WhatsApp** et cliquez sur **Configurer**.

## Étape 3 — Ajouter le numéro de l'agence

1. Dans le menu de gauche : **WhatsApp → Configuration de l'API (API Setup)**.
2. En bas de page, cliquez sur **Ajouter un numéro de téléphone**.
3. Remplissez le profil : nom affiché (nom de l'agence), catégorie (ex. « Automobile »), description.
4. Saisissez le numéro dédié, choisissez **SMS** ou **Appel vocal**, puis entrez le code reçu.
5. Le numéro apparaît maintenant dans la liste « De (From) ».

## Étape 4 — Copier le « Phone Number ID »

1. Toujours dans **WhatsApp → Configuration de l'API**, sélectionnez votre numéro dans la liste **De (From)**.
2. Sous le numéro s'affiche **Phone number ID** (une suite d'environ 15 chiffres, ex. `123456789012345`).
3. Copiez-le et gardez-le de côté.
   - ⚠️ Ne confondez pas avec le « WhatsApp Business Account ID », qui est différent.

## Étape 5 — Créer un jeton d'accès PERMANENT (Access Token)

Le jeton « temporaire » affiché sur la page expire au bout de 24 h : il ne faut **pas** l'utiliser.

1. Ouvrez **https://business.facebook.com/settings** (Paramètres de l'entreprise).
2. Menu **Utilisateurs → Utilisateurs système** → **Ajouter**.
   - Nom : `app-agence`, rôle : **Administrateur** → **Créer**.
3. Sélectionnez cet utilisateur système → **Assigner des ressources** :
   - Onglet **Apps** : cochez votre app, activez **Contrôle total** → **Enregistrer**.
   - Onglet **Comptes WhatsApp** : cochez votre compte WhatsApp, activez **Contrôle total** → **Enregistrer**.
4. Cliquez sur **Générer un nouveau token** :
   - App : votre app.
   - Expiration : **Jamais**.
   - Autorisations : cochez **whatsapp_business_messaging** et **whatsapp_business_management**.
   - **Générer le token**.
5. Copiez le token (il commence par `EAA…`). ⚠️ Il ne sera plus jamais affiché : collez-le tout de suite dans un endroit sûr.
   Ne le communiquez à personne.

## Étape 6 — Ajouter un moyen de paiement

Meta facture les messages envoyés à l'initiative de l'agence (quelques dinars par message).

1. **https://business.facebook.com/settings** → **Comptes WhatsApp** → votre compte → **Paramètres de paiement**.
2. Ajoutez une carte bancaire (Visa / Mastercard internationale).

Sans moyen de paiement, les envois aux clients sont refusés.

## Étape 7 — Créer le modèle de message (template)

Un modèle approuvé est **obligatoire** pour envoyer un document à un client qui ne vous a pas écrit dans les dernières 24 h (cas le plus courant).

1. Ouvrez **https://business.facebook.com/wa/manage/message-templates** → **Créer un modèle**.
2. Catégorie : **Utilitaire (Utility)**.
3. Nom : `document_delivery` (minuscules et tiret bas uniquement, sans espace ni accent).
4. Langue : **Français** (ou Arabe si vous préférez — retenez votre choix pour l'étape 8).
5. Contenu :
   - **En-tête (Header)** : choisissez **Document** (obligatoire).
   - **Corps (Body)** : un texte contenant **une seule variable** `{{1}}` (le nom du client), par exemple :
     > Bonjour {{1}}, veuillez trouver ci-joint votre document de location. Merci de votre confiance.
   - Exemple de variable demandé par Meta : `Ahmed Benali`. Exemple de document : n'importe quel PDF.
   - Pied de page et boutons : facultatifs.
6. **Envoyer pour validation**. L'approbation prend généralement de quelques minutes à 24 h.
   Attendez le statut **Actif / Approuvé** avant de tester un envoi.

## Étape 8 — Remplir les paramètres dans l'application

Dans l'application : **Paramètres → onglet 💬 WhatsApp**, puis remplissez :

| Champ | Quoi mettre |
|---|---|
| **Activer l'envoi automatique** | Cochez la case |
| **Numéro WhatsApp Business** | Le numéro de l'agence, ex. `+213 555 12 34 56` (affichage uniquement) |
| **Phone Number ID \*** | La valeur copiée à l'étape 4 |
| **Access Token \*** | Le token permanent de l'étape 5 (`EAA…`) |
| **Indicatif pays** | `213` (Algérie) — ajouté automatiquement aux numéros clients du type `0555…` |
| **Version API** | Laissez `v21.0` |
| **Nom du modèle (template)** | `document_delivery` (exactement le nom de l'étape 7) |
| **Langue du modèle** | La même langue qu'à l'étape 7 (`fr` pour Français, `ar` pour Arabe) |

1. Cliquez sur **Tester la connexion** : un message vert avec le nom de votre numéro doit s'afficher.
2. Cliquez sur **Enregistrer**.

## Étape 9 — Faire un essai réel

1. Ouvrez une réservation dont le client a **votre propre numéro** de téléphone.
2. Utilisez le bouton d'envoi du contrat par WhatsApp.
3. Vérifiez que le PDF arrive bien sur votre téléphone.

---

## En cas de problème

| Message / symptôme | Solution |
|---|---|
| « Phone Number ID et Access Token manquants » | Les deux champs obligatoires sont vides : refaites l'étape 8 et **Enregistrez**. |
| Test de connexion en erreur « Invalid OAuth access token » | Token erroné ou expiré : refaites l'étape 5 (expiration **Jamais**). |
| « Template name does not exist » | Le nom ou la langue du modèle ne correspond pas exactement à celui de Meta (étape 7). |
| « Template is not approved » | Attendez que le modèle soit **Approuvé** dans Meta. |
| « Payment method required » / envoi refusé | Ajoutez une carte bancaire (étape 6). |
| Le client ne reçoit rien | Vérifiez son numéro dans la fiche client (format `0555…` ou `+213555…`) et qu'il possède WhatsApp. |
| « Recipient phone number not in allowed list » | Le numéro de l'agence est encore en mode test : terminez l'ajout du vrai numéro (étape 3) et utilisez **son** Phone Number ID, pas celui du numéro de test. |

Pour revenir à l'envoi manuel gratuit à tout moment : décochez **Activer l'envoi automatique** puis **Enregistrer**.
