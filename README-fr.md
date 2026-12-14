# Le Coffee Shop — Amazon SQS et Amazon SNS en animation

*English version: [README.md](./README.md)*

**En ligne :** <https://ariel-tchougang.github.io/quick-demo-sqs-sns-visuals/?lang=fr> (GitHub Pages, la même page ; une copie locale marche aussi hors ligne).

Une page web animée qui explique les **files de messages (Amazon SQS)** et la
**publication/abonnement (Amazon SNS)** avec un café. Les caisses déposent les commandes dans une
file que les baristas traitent. Un haut-parleur annonce coupons, anecdotes et nouveaux produits à
ceux qui se sont abonnés.

Elle s’adresse à un public qui découvre ces services, dans un cours d’introduction ou un meetup. Tout
se pilote avec des boutons et des curseurs : vous déclenchez un coup de feu, une rupture de lait
d’avoine ou les filtres au moment précis où vous en parlez.

> [!WARNING]
> **C’est une animation, pas un client AWS.** La page n’appelle aucun service AWS, ne demande aucun
> compte et ne crée rien. Les comportements affichés suivent le comportement documenté de SQS et
> SNS, avec les simplifications listées dans [Quelle fidélité ?](#quelle-fidélité-).

| La file des commandes (SQS) | Le haut-parleur (SNS) |
|---|---|
| ![Scène SQS](docs/sqs-scene.png) | ![Scène SNS](docs/sns-scene.png) |
| ![Scène SQS, mode nuit](docs/sqs-scene-dark.png) | ![Scène SNS, mode nuit](docs/sns-scene-dark.png) |

---

## Lancer la page

Ouvrez [`index.html`](./index.html) dans un navigateur récent (Edge, Chrome, Firefox ou Safari).
C’est tout : pas d’installation, pas de build, pas de serveur, et la page fonctionne hors ligne.
Double-cliquez sur le fichier, ou publiez le dossier avec GitHub Pages ou n’importe quel hébergement
statique.

Adresses utiles (à ajouter à l’URL de la page) :

| Adresse | Ouvre |
|---|---|
| `#sqs` / `#sns` | directement une scène |
| `?lang=fr` / `?lang=en` | la page en français ou en anglais (le bouton en haut à droite bascule aussi) |
| `?theme=dark` / `?theme=light` | le mode nuit ou jour, sans le retenir (pour des captures) |
| `#sqs?auto=1` | la scène SQS qui joue toute seule, en boucle (écran d’attente avant une session) |
| `#sns?auto=1&mode=filter` | la scène SNS qui publie toute seule ; `mode` vaut `fanout`, `filter` ou `topics` |

La page démarre dans le thème clair ou sombre du système. Le bouton 🌙/☀️ en haut à droite bascule
entre le mode jour (salle lumineuse, projecteur faible) et le mode nuit, et retient le choix. La page
suit aussi le réglage *réduire les animations* : dans ce cas, les éléments changent de place sans
traverser l’écran.

---

## Scène 1 — La file des commandes (Amazon SQS)

| À l’écran | Dans SQS |
|---|---|
| Les caisses et l’appli mobile | des **producteurs** qui envoient des messages |
| Un ticket de commande | un **message** |
| La file des commandes | une **file standard** |
| Un barista | un **consommateur** qui interroge la file |
| Un ticket hachuré avec 🔒 | un message reçu : toujours dans la file, mais **invisible** pour les autres consommateurs pendant son **visibility timeout** |
| Le ticket disparaît une fois la boisson servie | le consommateur **supprime** le message après l’avoir traité |
| ↻ sur un ticket | le **nombre de réceptions** |
| *Essais avant le tableau* | le **maxReceiveCount** de la redrive policy |
| Le tableau du responsable *Commandes à revoir* | la **dead-letter queue (DLQ)** |
| *Remettre en file* | un **redrive de la DLQ** vers la file source |

Deux types d’échec, volontairement :

- 💧 **Lait renversé** : un échec passager. Le ticket retourne dans la file et l’essai suivant réussit
  en général.
- 🚫 **Rupture de lait d’avoine** : un échec permanent. Toutes les boissons à l’avoine échouent tant
  que la livraison n’est pas arrivée. Ce sont les « messages poison » que la DLQ met de côté après
  *n* essais, pour qu’ils cessent de bloquer les baristas.

### Déroulé en 5 minutes

1. **Découplage.** Réglez 2 caisses et 1 barista : les commandes s’accumulent, aucune n’est perdue.
   Appuyez sur *Baristas en pause* : les caisses continuent de prendre des commandes, elles
   n’attendent pas les baristas. La file absorbe l’écart.
2. **Plus de consommateurs.** Appuyez sur *Coup de feu* (20 commandes d’un coup), puis ajoutez des
   baristas : la file se vide plus vite. Observez les tickets 🔒 : un ticket en préparation reste
   dans la file, mais aucun autre barista ne peut le prendre.
3. **Échecs passagers.** Réglez *Lait renversé* sur 30 % : les tickets ratés reviennent avec ↻1 et
   sont servis à l’essai suivant. Rien n’arrive au tableau.
4. **Un échec permanent.** Activez *Rupture de lait d’avoine* : les boissons à l’avoine échouent deux
   fois puis finissent au tableau du responsable, et les autres boissons continuent de sortir.
5. **Le redrive, mal puis bien.** Appuyez sur *Remettre en file* sans la livraison : les tickets
   reviennent… et retournent au tableau. Appuyez d’abord sur *Livraison reçue*, puis sur
   *Remettre en file* : ils sont servis. On corrige la cause, puis on relance.
6. Concluez sur la phrase en bas de l’écran : *on retente ce qui peut réussir, on met de côté ce qui
   échouera toujours.*

### Option — Auto Scaling des baristas

Par défaut, la scène parle de la file : on ajoute les baristas à la main. Activez **Auto Scaling** et
l’équipe suit le **backlog par barista** (tickets en attente ÷ baristas), la métrique documentée par
AWS pour scaler les consommateurs d’une file SQS. Sa cible se déduit de l’attente acceptée : environ
10 secondes ÷ environ 3 secondes par boisson ≈ 3 tickets par barista. Un barista appelé enfile
d’abord son tablier (le warm-up). La démo compagnon
[ELB + Auto Scaling](https://ariel-tchougang.github.io/quick-demo-elb-asg-visuals/?lang=fr) ([dépôt](https://github.com/ariel-tchougang/quick-demo-elb-asg-visuals)) emmène le même café
à l’heure de pointe et va plus loin sur le scaling ; le lien en bas de cette scène l’ouvre.

---

## Scène 2 — Le haut-parleur (Amazon SNS)

| À l’écran | Dans SNS |
|---|---|
| Le marketing et l’équipe produit | des **éditeurs** (publishers) |
| Le haut-parleur `cafe-news` | un **topic** |
| Alice (e-mail), Bob (SMS), l’appli mobile (push), le programme de fidélité (file SQS), l’écran de vitrine (Lambda) | des **abonnements** avec des protocoles différents |
| `category: coupons` sur l’enveloppe | un **attribut de message** |
| `{"category": ["coupons"]}` sur une carte | une **politique de filtrage** de l’abonnement |
| ⛔ au niveau du topic | un message qui ne correspond pas à la politique de filtrage : il n’est pas livré à cet abonné |

Trois onglets, trois conceptions :

- **A · Tout le monde reçoit tout** : un topic, aucun filtre. Chaque message est copié vers tous les
  abonnés (*fan-out*).
- **B · Chacun ses goûts** : même topic, mais chaque abonnement a une politique de filtrage. Alice ne
  reçoit que les coupons, Bob que les nouveautés, l’appli reçoit tout.
- **C · Un topic par thème** : trois topics, aucun filtre. Même résultat qu’en B avec une autre
  conception, une bonne amorce de discussion sur le choix entre les deux.

Le programme de fidélité est abonné **à travers une file SQS**. Mettez-le hors ligne : ses messages
attendent dans la file, puis il rattrape son retard une fois revenu en ligne. C’est le pont entre les
deux scènes : SNS pousse tout de suite, SQS garde les messages jusqu’à ce que le consommateur soit prêt.

### Déroulé en 3 minutes

1. En **A**, publiez un coupon : toutes les cartes le reçoivent, même celles qu’il n’intéresse pas.
2. Passez en **B** et publiez un message de chaque (*Un de chaque*) : regardez les ⛔ au niveau du
   topic et les compteurs sur les cartes. Lisez une politique de filtrage à voix haute.
3. Passez en **C** : mêmes livraisons, mais ce sont maintenant les éditeurs qui choisissent un topic.
4. Mettez le programme de fidélité hors ligne, publiez deux coupons, remettez-le en ligne : rien
   n’est perdu.

---

## Quelle fidélité ?

La page simplifie volontairement. Voici ce qu’il faut garder en tête avant de transposer à un vrai
système :

| Dans l’animation | En réalité |
|---|---|
| Un ticket raté redevient visible **tout de suite**. | Un message non supprimé redevient visible à l’expiration de son **visibility timeout**, sauf si le consommateur la raccourcit avec `ChangeMessageVisibility`. |
| Un ticket retenté repart **en fin de file**. | Une file standard ne garantit qu’un **ordre approximatif** (best-effort). Pour un ordre strict, utilisez une file FIFO (voir plus bas). |
| Un ticket n’est jamais préparé deux fois. | Les files standard livrent **au moins une fois** : un consommateur peut parfois recevoir deux fois le même message. Les consommateurs doivent être **idempotents**. |
| Les baristas prennent un ticket dès qu’ils sont libres. | Les consommateurs **interrogent** la file (`ReceiveMessage`, idéalement en long polling) et peuvent recevoir jusqu’à 10 messages par appel. |
| *Remettre en file* déplace tout le tableau. | Un redrive de DLQ (console *Start DLQ redrive*, API `StartMessageMoveTask`) renvoie les messages vers la file source ou vers une autre file, à un débit réglable. |
| Les filtres ne regardent que l’attribut `category`. | Les politiques de filtrage peuvent porter sur les attributs ou sur le **corps du message**, avec préfixes, plages numériques, `anything-but`, etc. |
| Chaque abonné reçoit son message instantanément. | SNS retente les livraisons échouées selon la politique de chaque protocole. Un abonnement peut avoir sa propre DLQ (une file SQS) pour les messages non livrés. Un abonnement e-mail doit être confirmé, et les SMS ont leurs propres règles d’envoi. |
| SNS livre directement dans la file du programme de fidélité. | La file SQS a besoin d’une **politique d’accès** qui autorise le topic à y envoyer des messages. |
| Le scaling réagit en quelques secondes ; un warm-up dure 6 secondes. | Les politiques travaillent sur des métriques CloudWatch agrégées sur une minute ou plus (backlog par instance, CPU moyen, etc.), et une instance EC2 met une minute ou plus à être prête. |
| L’Auto Scaling de la scène SQS suit « tickets en attente ÷ baristas ». | L’approche documentée publie ce backlog par instance comme métrique personnalisée et la suit. |

> [!WARNING]
> Les valeurs à l’écran (temps de préparation, rythme des commandes, 20 commandes pour un coup de
> feu) sont choisies pour la lisibilité, pas tirées des quotas AWS. Pour les vraies limites (taille
> des messages, rétention, débit, messages en vol), consultez les pages
> [quotas Amazon SQS](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-quotas.html)
> et [quotas Amazon SNS](https://docs.aws.amazon.com/general/latest/gr/sns.html).

**Ordre des messages :** pour aller plus loin sur l’ordre (files standard ou FIFO), la démo
compagnon [aws-sqs-ordering-demo-serverless](https://github.com/ariel-tchougang/aws-sqs-ordering-demo-serverless)
déploie les deux côte à côte.

---

## Sous le capot

```text
quick-demo-sqs-sns-visuals/
├── index.html          la page (pas de build, scripts classiques, fonctionne en file://)
├── css/style.css       thèmes clair et sombre
├── js/
│   ├── i18n.js         textes anglais et français
│   ├── autoscaler.js   la politique target tracking de l’option Auto Scaling (sans DOM)
│   ├── sim-sqs.js      la simulation de la file (sans DOM)
│   ├── sim-sns.js      la simulation du topic (sans DOM)
│   ├── ui-common.js    utilitaires DOM et animations
│   ├── ui-sqs.js       scène 1
│   ├── ui-sns.js       scène 2
│   └── app.js          navigation, langue, habillage de la page
├── tests/              tests des simulations et de la politique de scaling
└── docs/               captures d’écran pour ce README (jour et nuit)
```

Les simulations sont du JavaScript pur, indépendant de la page : leur comportement est testé à part.
Avec Node.js 18 ou plus récent :

```bash
node --test
```

---

## Licence

MIT, voir [LICENSE](./LICENSE).
