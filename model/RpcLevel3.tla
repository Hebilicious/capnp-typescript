---- MODULE RpcLevel3 ----
EXTENDS Naturals

CONSTANTS Vats

VARIABLES
    provisionState,
    expectedRecipient,
    acceptState,
    acceptVat,
    acceptEmbargo,
    disembargoed,
    provideQKeyLive,
    vineLive,
    acceptDeliveries

vars == <<
    provisionState, expectedRecipient, acceptState, acceptVat, acceptEmbargo,
    disembargoed, provideQKeyLive, vineLive, acceptDeliveries
>>

Init ==
    /\ provisionState = "none"
    /\ expectedRecipient = "none"
    /\ acceptState = "none"
    /\ acceptVat = "none"
    /\ acceptEmbargo = FALSE
    /\ disembargoed = FALSE
    /\ provideQKeyLive = FALSE
    /\ vineLive = FALSE
    /\ acceptDeliveries = 0

ProvideFirst(recipient) ==
    /\ provisionState = "none"
    /\ acceptState = "none"
    /\ provisionState' = "provided"
    /\ expectedRecipient' = recipient
    /\ provideQKeyLive' = TRUE
    /\ vineLive' = TRUE
    /\ UNCHANGED <<acceptState, acceptVat, acceptEmbargo, disembargoed, acceptDeliveries>>

AcceptFirst(vat, embargo) ==
    /\ provisionState = "none"
    /\ acceptState = "none"
    /\ acceptState' = "pending"
    /\ acceptVat' = vat
    /\ acceptEmbargo' = embargo
    /\ UNCHANGED <<provisionState, expectedRecipient, disembargoed, provideQKeyLive, vineLive, acceptDeliveries>>

ProvideAfterAccept(recipient) ==
    /\ provisionState = "none"
    /\ acceptState = "pending"
    /\ expectedRecipient' = recipient
    /\ vineLive' = TRUE
    /\ IF acceptVat = recipient THEN
           IF ~acceptEmbargo \/ disembargoed THEN
               /\ provisionState' = "delivered"
               /\ acceptState' = "delivered"
               /\ provideQKeyLive' = FALSE
               /\ acceptDeliveries' = acceptDeliveries + 1
           ELSE
               /\ provisionState' = "waitingEmbargo"
               /\ provideQKeyLive' = TRUE
               /\ UNCHANGED <<acceptState, acceptDeliveries>>
       ELSE
           /\ provisionState' = "provided"
           /\ provideQKeyLive' = TRUE
           /\ UNCHANGED <<acceptState, acceptDeliveries>>
    /\ UNCHANGED <<acceptVat, acceptEmbargo, disembargoed>>

AcceptAfterProvide(vat, embargo) ==
    /\ provisionState = "provided"
    /\ acceptState \in {"none", "rejected"}
    /\ IF vat /= expectedRecipient THEN
           /\ acceptState' = "rejected"
           /\ acceptVat' = vat
           /\ acceptEmbargo' = embargo
           /\ UNCHANGED <<provisionState, provideQKeyLive, acceptDeliveries>>
       ELSE IF ~embargo \/ disembargoed THEN
           /\ provisionState' = "delivered"
           /\ acceptState' = "delivered"
           /\ acceptVat' = vat
           /\ acceptEmbargo' = embargo
           /\ provideQKeyLive' = FALSE
           /\ acceptDeliveries' = acceptDeliveries + 1
       ELSE
           /\ provisionState' = "waitingEmbargo"
           /\ acceptState' = "pending"
           /\ acceptVat' = vat
           /\ acceptEmbargo' = TRUE
           /\ UNCHANGED <<provideQKeyLive, acceptDeliveries>>
    /\ UNCHANGED <<expectedRecipient, disembargoed, vineLive>>

DuplicateAccept(vat) ==
    /\ acceptState \in {"pending", "delivered"}
    /\ UNCHANGED vars

DisembargoProvide ==
    /\ provideQKeyLive
    /\ ~disembargoed
    /\ disembargoed' = TRUE
    /\ IF provisionState = "waitingEmbargo" THEN
           /\ provisionState' = "delivered"
           /\ acceptState' = "delivered"
           /\ provideQKeyLive' = FALSE
           /\ acceptDeliveries' = acceptDeliveries + 1
       ELSE
           /\ UNCHANGED <<provisionState, acceptState, provideQKeyLive, acceptDeliveries>>
    /\ UNCHANGED <<expectedRecipient, acceptVat, acceptEmbargo, vineLive>>

ReleaseVine ==
    /\ vineLive
    /\ acceptState = "delivered"
    /\ (~acceptEmbargo \/ disembargoed)
    /\ vineLive' = FALSE
    /\ UNCHANGED <<provisionState, expectedRecipient, acceptState, acceptVat, acceptEmbargo, disembargoed, provideQKeyLive, acceptDeliveries>>

CancelProvide ==
    /\ provisionState \in {"provided", "waitingEmbargo"}
    /\ provisionState' = "canceled"
    /\ provideQKeyLive' = FALSE
    /\ vineLive' = FALSE
    /\ acceptState' = IF acceptState = "pending" THEN "rejected" ELSE acceptState
    /\ UNCHANGED <<expectedRecipient, acceptVat, acceptEmbargo, disembargoed, acceptDeliveries>>

Next ==
    \/ \E r \in Vats : ProvideFirst(r)
    \/ \E v \in Vats : \E e \in BOOLEAN : AcceptFirst(v, e)
    \/ \E r \in Vats : ProvideAfterAccept(r)
    \/ \E v \in Vats : \E e \in BOOLEAN : AcceptAfterProvide(v, e)
    \/ \E v \in Vats : DuplicateAccept(v)
    \/ DisembargoProvide
    \/ ReleaseVine
    \/ CancelProvide

Spec == Init /\ [][Next]_vars

RecipientAuthenticated ==
    acceptState = "delivered" => acceptVat = expectedRecipient

NoDuplicateAccept == acceptDeliveries <= 1

EmbargoBeforeDelivery ==
    (acceptState = "delivered" /\ acceptEmbargo) => disembargoed

EmbargoBeforeVineRelease ==
    (~vineLive /\ acceptEmbargo /\ provisionState \in {"provided", "waitingEmbargo"}) => disembargoed

ProvideKeyCleanedUp ==
    provisionState \in {"delivered", "canceled"} => ~provideQKeyLive

DeliveredNeverReverts ==
    [][acceptState = "delivered" => acceptState' = "delivered"]_vars
====
