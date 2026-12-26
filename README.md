# Cotéo — scan et cote de cartes

Appli web (installable sur Android) pour scanner des cartes à collectionner Pokémon avec la caméra en direct, les ranger en collections et suivre leur cote Cardmarket.

- **Reconnaissance** : photo envoyée à l'API Gemini de Google avec la clé de l'utilisateur (gardée seulement sur son téléphone). Le modèle Flash le plus récent est choisi automatiquement.
- **Cartes et prix** : [TCGdex](https://tcgdex.dev) (cartes françaises, prix Cardmarket). La base `data/db.json` est reconstruite chaque lundi par l'action GitHub *Mise à jour des prix* ; les prix d'une carte sont aussi actualisés en direct quand on la consulte.
- **Collections** : stockées sur le téléphone, avec sauvegarde / restauration en fichier. L'appli Android sauvegarde aussi toute seule (Téléchargements/Coteo et sauvegarde Google du téléphone), sans les photos ni la clé d'API.

Appli non officielle, non affiliée à Nintendo, Creatures, GAME FREAK ni à The Pokémon Company.

Fonctions : scan carte / classeur / rafale automatique (les scans restent après fermeture), langue des cartes, images des cartes, photos recto/verso, annonces eBay prêtes à copier (une par exemplaire), suivi des ventes avec bénéfice réel, recherche par nom, numéro et série avec tolérance aux fautes, évolution de la valeur de la collection.

Les cartes japonaises, coréennes et chinoises n'ont pas de cote automatique : leur valeur se saisit à la main.
