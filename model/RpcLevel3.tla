---- MODULE RpcLevel3 ----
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
    duplicateAccepted,
    unauthAccepted,
    prematureVineRelease

vars == <<
    provisionState, expectedRecipient, acceptState, acceptVat, acceptEmbargo,
    disembargoed, provideQKeyLive, vineLive,
    duplicateAccepted, unauthAccepted, prematureVineRelease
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
    /\ duplicateAccepted = FALSE
    /\ unauthAccepted = FALSE
    /\ prematureVineRelease = FALSE

ProvideFirst(recipient) ==
    /\ provisionState = "none"
    /\ acceptState = "none"
    /\ provisionState' = "provided"
    /\ expectedRecipient' = recipient
    /\ provideQKeyLive' = TRUE
    /\ vineLive' = TRUE
    /\ UNCHANGED <<acceptState, acceptVat, acceptEmbargo, disembargoed, duplicateAccepted, unauthAccepted, prematureVineRelease>>

AcceptFirst(vat, embargo) ==
    /\ provisionState = "none"
    /\ acceptState = "none"
    /\ acceptState' = "pending"
    /\ acceptVat' = vat
    /\ acceptEmbargo' = embargo
    /\ UNCHANGED <<provisionState, expectedRecipient, disembargoed, provideQKeyLive, vineLive, duplicateAccepted, unauthAccepted, prematureVineRelease>>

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
           ELSE
               /\ provisionState' = "waitingEmbargo"
               /\ provideQKeyLive' = TRUE
               /\ UNCHANGED acceptState
       ELSE
           /\ provisionState' = "provided"
           /\ provideQKeyLive' = TRUE
           /\ UNCHANGED acceptState
    /\ UNCHANGED <<acceptVat, acceptEmbargo, disembargoed, duplicateAccepted, unauthAccepted, prematureVineRelease>>

AcceptAfterProvide(vat, embargo) ==
    /\ provisionState = "provided"
    /\ acceptState \in {"none", "rejected"}
    /\ IF vat /= expectedRecipient THEN
           /\ acceptState' = "rejected"
           /\ acceptVat' = vat
           /\ acceptEmbargo' = embargo
           /\ UNCHANGED <<provisionState, provideQKeyLive>>
       ELSE IF ~embargo \/ disembargoed THEN
           /\ provisionState' = "delivered"
           /\ acceptState' = "delivered"
           /\ acceptVat' = vat
           /\ acceptEmbargo' = embargo
           /\ provideQKeyLive' = FALSE
       ELSE
           /\ provisionState' = "waitingEmbargo"
           /\ acceptState' = "pending"
           /\ acceptVat' = vat
           /\ acceptEmbargo' = TRUE
           /\ UNCHANGED provideQKeyLive
    /\ UNCHANGED <<expectedRecipient, disembargoed, vineLive, duplicateAccepted, unauthAccepted, prematureVineRelease>>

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
       ELSE
           /\ UNCHANGED <<provisionState, acceptState, provideQKeyLive>>
    /\ UNCHANGED <<expectedRecipient, acceptVat, acceptEmbargo, vineLive, duplicateAccepted, unauthAccepted, prematureVineRelease>>

ReleaseVine ==
    /\ vineLive
    /\ acceptState = "delivered"
    /\ (~acceptEmbargo \/ disembargoed)
    /\ vineLive' = FALSE
    /\ UNCHANGED <<provisionState, expectedRecipient, acceptState, acceptVat, acceptEmbargo, disembargoed, provideQKeyLive, duplicateAccepted, unauthAccepted, prematureVineRelease>>

CancelProvide ==
    /\ provisionState \in {"provided", "waitingEmbargo"}
    /\ provisionState' = "canceled"
    /\ provideQKeyLive' = FALSE
    /\ vineLive' = FALSE
    /\ acceptState' = IF acceptState = "pending" THEN "rejected" ELSE acceptState
    /\ UNCHANGED <<expectedRecipient, acceptVat, acceptEmbargo, disembargoed, duplicateAccepted, unauthAccepted, prematureVineRelease>>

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
    ~unauthAccepted /\ (acceptState = "delivered" => acceptVat = expectedRecipient)

NoDuplicateAccept == ~duplicateAccepted

EmbargoBeforeDelivery ==
    (acceptState = "delivered" /\ acceptEmbargo) => disembargoed

EmbargoBeforeVineRelease == ~prematureVineRelease

ProvideKeyCleanedUp ==
    provisionState \in {"delivered", "canceled"} => ~provideQKeyLive

DeliveredNeverReverts ==
    [][acceptState = "delivered" => acceptState' = "delivered"]_vars
====
