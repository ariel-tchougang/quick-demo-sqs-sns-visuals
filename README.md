# The Coffee Shop — Amazon SQS and Amazon SNS, animated

*Version française : [README-fr.md](./README-fr.md)*

**Online:** <https://ariel-tchougang.github.io/quick-demo-sqs-sns-visuals/> (GitHub Pages, the same page; it still works offline from a copy).

An animated web page that explains **message queues (Amazon SQS)** and **publish/subscribe
(Amazon SNS)** with a coffee shop. Registers drop orders into a line that baristas work through.
A loudspeaker announces coupons, coffee trivia and new products to whoever subscribed.

It is made for an audience meeting these services for the first time, in an introductory course
or a meetup. You drive everything with buttons and sliders, so you can stage a rush hour, run out
of oat milk or switch on filters at the exact moment you are talking about them.

> [!WARNING]
> **This is an animation, not a client for AWS.** The page calls no AWS service, needs no
> account and creates nothing. The behaviours you see on screen follow the documented behaviour
> of SQS and SNS, with the simplifications listed in
> [How faithful is it?](#how-faithful-is-it).

| The order line (SQS) | The loudspeaker (SNS) |
|---|---|
| ![SQS scene](docs/sqs-scene.png) | ![SNS scene](docs/sns-scene.png) |
| ![SQS scene, night mode](docs/sqs-scene-dark.png) | ![SNS scene, night mode](docs/sns-scene-dark.png) |

---

## Run it

Open [`index.html`](./index.html) in a recent browser (Edge, Chrome, Firefox or Safari). That's
all. There's no install, no build and no server, and it works offline: double-click the file, or
publish the folder with GitHub Pages or any static host.

Useful addresses (append to the page URL):

| Address | Opens |
|---|---|
| `#sqs` / `#sns` | a scene directly |
| `?lang=fr` / `?lang=en` | the page in French or English (the button in the top right toggles it too) |
| `?theme=dark` / `?theme=light` | night or day mode, without remembering it (for screenshots) |
| `#sqs?auto=1` | the SQS scene playing on its own, in a loop (a waiting screen before a session) |
| `#sns?auto=1&mode=filter` | the SNS scene publishing on its own; `mode` is `fanout`, `filter` or `topics` |

The page starts in the system's light or dark theme. The 🌙/☀️ button in the top right switches
between day mode (bright rooms, weak projectors) and night mode, and remembers the choice. The
page also follows the *reduce motion* setting: with reduced motion, things change place without
travelling across the screen.

---

## Scene 1 — The order line (Amazon SQS)

| On screen | In SQS |
|---|---|
| Registers and the mobile app | **producers** sending messages |
| An order ticket | a **message** |
| The order line | a **standard queue** |
| A barista | a **consumer** polling the queue |
| A striped ticket with 🔒 | a received message: still in the queue, **invisible** to the other consumers during its **visibility timeout** |
| The ticket disappears after the drink is served | the consumer **deletes** the message after processing it |
| ↻ on a ticket | the **receive count** |
| *Attempts before the board* | the **maxReceiveCount** of the redrive policy |
| The manager's board *Orders to review* | the **dead-letter queue (DLQ)** |
| *Back to the queue* | a **DLQ redrive** to the source queue |

Two kinds of failure, on purpose:

- 💧 **Spilled milk** is a passing failure. The ticket goes back in the line and the next attempt
  usually succeeds.
- 🚫 **Out of oat milk** is a permanent failure. Every oat drink fails until the delivery arrives.
  These are the "poison messages" that the DLQ takes out of the way after *n* attempts, so they
  stop blocking the baristas.

### A 5-minute walkthrough

1. **Decoupling.** Set 2 registers and 1 barista. Orders pile up, and none is lost. Then press
   *Baristas on a break*: the registers keep taking orders, because they don't wait for the
   baristas. The queue absorbs the difference.
2. **Scaling consumers.** Press *Rush hour* (20 orders at once), then add baristas. The line
   empties faster. Notice the 🔒 tickets: a ticket being prepared stays in the queue, but no
   other barista can take it.
3. **Passing failures.** Set *Spilled milk* to 30 %. Failed tickets come back with ↻1 and are
   served on the next attempt. Nothing reaches the board.
4. **A permanent failure.** Switch on *Out of oat milk*. Oat drinks fail twice, then end up on
   the manager's board, and the other drinks keep flowing.
5. **Redrive, the wrong way and the right way.** Press *Back to the queue* without the
   delivery: the tickets come back… and land on the board again. Now press *Delivery received*
   first, then *Back to the queue*: they are served. Fix the cause, then redrive.
6. Close on the line at the bottom of the screen: *retry what can succeed; set aside what will
   always fail.*

### Option — Auto Scaling the baristas

By default the scene is about the queue: you add baristas by hand. Switch **Auto Scaling** on
and the team follows the **backlog per barista** (tickets waiting ÷ baristas), the metric AWS
documents for scaling consumers of an SQS queue. You derive its target from the wait you accept:
about 10 seconds ÷ about 3 seconds per drink ≈ 3 tickets per barista. A barista called in puts
an apron on first (the warm-up). The companion demo
[ELB + Auto Scaling](https://ariel-tchougang.github.io/quick-demo-elb-asg-visuals/) ([repository](https://github.com/ariel-tchougang/quick-demo-elb-asg-visuals)) takes the same
coffee shop to rush hour and goes further on scaling; the link at the bottom of this scene opens it.

---

## Scene 2 — The loudspeaker (Amazon SNS)

| On screen | In SNS |
|---|---|
| Marketing and the product team | **publishers** |
| The loudspeaker `cafe-news` | a **topic** |
| Alice (email), Bob (SMS), the mobile app (push), the loyalty programme (SQS queue), the window display (Lambda) | **subscriptions** with different protocols |
| `category: coupons` on the envelope | a **message attribute** |
| `{"category": ["coupons"]}` on a card | a **subscription filter policy** |
| ⛔ at the topic | a message that doesn't match the filter policy: it isn't delivered to that subscriber |

Three tabs, three designs:

- **A · Everyone gets everything**: one topic and no filter, so each message is copied to every
  subscriber (*fan-out*).
- **B · Each to their taste**: same topic, but each subscription has a filter policy. Alice only
  gets coupons, Bob only new products, the app everything.
- **C · One topic per theme**: three topics and no filters. The result is the same as B, with
  another design. That's a good opening for a discussion about which one to choose.

The loyalty programme subscribes **through an SQS queue**. Take it offline: its messages wait in
the queue, then it catches up when it's back online. This is the bridge between the two scenes:
SNS pushes right away, while SQS keeps the messages until the consumer is ready.

### A 3-minute walkthrough

1. In **A**, publish a coupon: every card receives it, including the ones it doesn't interest.
2. Switch to **B** and publish one of each (*One of each*): watch the ⛔ at the topic and the
   counters on the cards. Read a filter policy out loud.
3. Switch to **C**: same deliveries, but now the publishers choose a topic.
4. Take the loyalty programme offline, publish two coupons, bring it back online. Nothing was
   lost.

---

## How faithful is it?

The page simplifies on purpose. Here's what to keep in mind before transposing it to a real
system:

| In the animation | In reality |
|---|---|
| A failed ticket is visible again **at once**. | A message that isn't deleted becomes visible again when its **visibility timeout** expires, unless the consumer shortens it with `ChangeMessageVisibility`. |
| A retried ticket goes to the **back of the line**. | A standard queue offers **best-effort ordering** only. For a strict order, use a FIFO queue (see below). |
| A ticket is never made twice. | Standard queues deliver **at least once**: a consumer can occasionally receive the same message twice. Consumers must be **idempotent**. |
| The baristas pick tickets as soon as they're free. | Consumers **poll** the queue (`ReceiveMessage`, ideally with long polling) and can receive up to 10 messages per call. |
| *Back to the queue* moves the whole board. | A DLQ redrive (console *Start DLQ redrive*, API `StartMessageMoveTask`) moves messages back to the source queue or to another queue, at a rate you can set. |
| Filters only look at the `category` attribute. | Filter policies can match message attributes or the **message body**, with prefixes, numeric ranges, `anything-but`, and more. |
| Every subscriber gets its message instantly. | SNS retries failed deliveries according to each protocol's policy. A subscription can have its own DLQ (an SQS queue) for messages it couldn't deliver. Email subscriptions must be confirmed, and SMS has its own sending rules. |
| SNS delivers straight into the loyalty queue. | The SQS queue needs an **access policy** that allows the topic to send to it. |
| Scaling reacts within seconds; a warm-up lasts 6 seconds. | Policies work on CloudWatch metrics aggregated over a minute or more (such as the backlog per instance or average CPU), and an EC2 instance takes a minute or more to be ready. |
| Auto Scaling in the SQS scene follows "tickets waiting ÷ baristas". | The documented approach publishes that backlog per instance as a custom metric and tracks it. |

> [!WARNING]
> The numbers on screen (time to make a drink, order rate, 20 orders for a rush) are chosen for
> readability, not taken from AWS quotas. For the real limits (message size, retention, throughput,
> in-flight messages), see the
> [Amazon SQS quotas](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-quotas.html)
> and [Amazon SNS quotas](https://docs.aws.amazon.com/general/latest/gr/sns.html) pages.

**Message order:** if you want to go further on ordering (standard versus FIFO queues), the
companion demo [aws-sqs-ordering-demo-serverless](https://github.com/ariel-tchougang/aws-sqs-ordering-demo-serverless)
deploys both side by side.

---

## Under the hood

```text
quick-demo-sqs-sns-visuals/
├── index.html          the page (no build, classic scripts, works from file://)
├── css/style.css       light and dark themes
├── js/
│   ├── i18n.js         English and French texts
│   ├── autoscaler.js   the target-tracking policy of the Auto Scaling option (no DOM)
│   ├── sim-sqs.js      the queue simulation (no DOM)
│   ├── sim-sns.js      the topic simulation (no DOM)
│   ├── ui-common.js    DOM helpers and animations
│   ├── ui-sqs.js       scene 1
│   ├── ui-sns.js       scene 2
│   └── app.js          routing, language, page chrome
├── tests/              tests of the simulations and of the scaling policy
└── docs/               screenshots for this README (day and night)
```

The simulations are plain JavaScript with no dependency on the page, so their behaviour is tested
on its own. With Node.js 18 or later:

```bash
node --test
```

---

## License

MIT, see [LICENSE](./LICENSE).
