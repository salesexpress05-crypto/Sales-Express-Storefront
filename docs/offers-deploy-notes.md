# Offers on the storefront: what ships and how to check it

## What this changes

A merchant can run a discount on one product, a whole category, or the whole shop, and the storefront
shows the discounted price with the old price struck through and the merchant's own words underneath.
The offer is data, so the till never has to know about it: a till save writes the product object and
deletes hidden products, and it can no longer erase an offer, because offers live in their own nodes.

## Where the data lives

```
storefrontPublic/<store>/offers/<productCode>      one product
storefrontPublic/<store>/offers/_category/<catKey> one category
storefrontPublic/<store>/offers/_shop              the whole shop
storefrontPublic/<store>/siteVisibility/<productCode>   { visible: false } hides the product
```

An offer is a small object:

```json
{ "kind": "amount" | "percent", "value": 16, "startsAt": "2026-12-01T00:00:00Z", "endsAt": "2026-12-08T00:00:00Z", "text": "عرض الأسبوع" }
```

- `kind: "amount"` makes `value` the new price in pounds; `kind: "percent"` takes `value` percent off.
  A percentage is capped at 90 so a typo cannot empty the shop.
- `endsAt` is required and must be a date. `startsAt` is optional; without it the offer runs immediately.
- `text` is optional, shown under the price, trimmed at 140 characters.
- An offer is ignored unless the resulting price is above zero and strictly below the till price, so a
  mistyped offer can never raise a price or invent a discount.

The deepest running offer wins and only one applies: the product's own offer, then its category's, then
the shop's.

## How the page reads it

1. One shallow read of the store node lists which nodes exist.
2. `offers` and `siteVisibility` are fetched only when the shallow read says they are there.

A store that has never had an offer therefore costs one small request and produces **no 404s**. Two 404s
on every load of every store would fill the log with noise and hide the real error when one arrives.

If the shallow read itself fails, the page asks for both nodes anyway: a store that has an offer must
still show it, and one wasted 404 is better than a silently missing discount.

## Two kinds of hiding, both deliberate

- `siteVisibility/<code>.visible === false`: the product is off the site but still sellable in the till.
- A product with no usable price (missing, not a number, or zero) is hidden from the site and **counted**,
  so the merchant's control screen can say how many are hidden and why. A card at 0.00 is an invitation
  to order at zero, and a card that vanishes with no explanation is the other way to lose his trust.
  The count is exposed as `window.SE_SITE_STATS.hiddenNoPrice`.

A product with no name is left alone: an ugly card at a real price is not a money risk.

## The case nobody tests after launch: an expired offer

**An offer whose `endsAt` has passed is meant to be silent.** The card falls back to the till price: no
discounted price, no struck price, no offer line, no error, no console message. This is the normal state
of every offer that ever ran, and it is the one that will be seen most often in a year's time.

Check it after every launch, in two minutes:

1. Set an offer's `endsAt` to a time in the past and reload the store page.
2. The card shows the plain till price and nothing else. That is correct, not broken.
3. Set `endsAt` to a few minutes ahead, reload: the discount appears. Wait past the end, reload: it is gone.

An offer with no `endsAt`, or an `endsAt` that is not a date, never runs. That is also deliberate: a
discount with no end is a mistake waiting to cost the merchant money.

## Before any offer goes live: the order path

The card, the product sheet and the structured data all quote the offer price. The cart and the order do
not: they still charge the till price, because the server works out its own unit price and knows nothing
about offers. On a 20.00 product with a 16.00 offer the card says 16.00 and the cart says 20.00 - measured,
not assumed.

So an offer must not be switched on until one of these is true:
- the order path honours offers, with the server as the authority (it validates the offer against its own
  copy of the data rather than trusting a price sent by the browser), or
- the cashier apps apply the same offer when the customer pays at the counter.

Until then the site shows a price the shop will not take.

## What this branch does not include

- The control screens in the Windows cashier and the Android cashier. The site can show an offer; nothing
  can set one yet.
- The deploy itself. This branch is not merged and not deployed.
