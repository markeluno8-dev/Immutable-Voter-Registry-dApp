;; contracts/voter-registry-v2.clar
(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-ALREADY-REGISTERED u101)
(define-constant ERR-NOT-REGISTERED u102)
(define-constant ERR-INVALID-DID-HASH u103)
(define-constant ERR-DID-COLLISION u104)
(define-constant ERR-VOTER-BANNED u105)
(define-constant ERR-INVALID-METADATA u106)
(define-constant ERR-REVOKED u107)
(define-constant ERR-INVALID-PROOF-TIMESTAMP u108)
(define-constant ERR-ELECTION-BIT-OUT-OF-RANGE u109)

(define-data-var contract-owner principal tx-sender)
(define-data-var registry-nonce uint u0)
(define-data-var max-elections uint u256)

(define-constant STATUS-ACTIVE u1)
(define-constant STATUS-BANNED u2)
(define-constant STATUS-REVOKED u3)

(define-map voter-registry
  { did-hash: (buff 32) }
  {
    status: uint,
    registered-at: uint,
    registered-by: principal,
    election-bits: uint,
    metadata-uri: (optional (string-ascii 256)),
    proof-timestamp: uint,
    updated-at: uint
  }
)

(define-map did-to-hash principal (buff 32))
(define-map election-names uint (string-ascii 64))

(define-read-only (get-voter (did-hash (buff 32)))
  (map-get? voter-registry { did-hash: did-hash })
)

(define-read-only (is-registered (did-hash (buff 32)))
  (is-some (map-get? voter-registry { did-hash: did-hash }))
)

(define-read-only (is-active (did-hash (buff 32)))
  (match (map-get? voter-registry { did-hash: did-hash })
    voter (is-eq (get status voter) STATUS-ACTIVE)
    false
  )
)

(define-read-only (has-voted-in-election (did-hash (buff 32)) (election-id uint))
  (match (map-get? voter-registry { did-hash: did-hash })
    voter (if (>= election-id (var-get max-elections)) false
           (is-eq (bit-and (get election-bits voter) (bit-shl u1 election-id)) (bit-shl u1 election-id)))
    false
  )
)

(define-read-only (get-did-hash (principal principal))
  (map-get? did-to-hash principal)
)

(define-read-only (get-election-name (election-id uint))
  (map-get? election-names election-id)
)

(define-private (valid-did-hash (hash (buff 32)))
  (and (is-eq (len hash) u32) (not (is-eq hash 0x0000000000000000000000000000000000000000000000000000000000000000)))
)

(define-private (valid-metadata (uri (optional (string-ascii 256))))
  (match uri
    str (and (>= (len str) u0) (<= (len str) u256))
    true
  )
)

(define-public (register-voter
    (did-hash (buff 32))
    (metadata-uri (optional (string-ascii 256)))
    (proof-timestamp uint)
  )
  (let (
    (existing (map-get? voter-registry { did-hash: did-hash }))
    (caller tx-sender)
    (current-nonce (var-get registry-nonce))
    (current-height block-height)
  )
    (asserts! (valid-did-hash did-hash) (err ERR-INVALID-DID-HASH))
    (asserts! (valid-metadata metadata-uri) (err ERR-INVALID-METADATA))
    (asserts! (> proof-timestamp u0) (err ERR-INVALID-PROOF-TIMESTAMP))
    (asserts! (is-none existing) (err ERR-ALREADY-REGISTERED))
    (asserts! (is-none (map-get? did-to-hash caller)) (err ERR-DID-COLLISION))
    (map-set voter-registry
      { did-hash: did-hash }
      {
        status: STATUS-ACTIVE,
        registered-at: current-height,
        registered-by: caller,
        election-bits: u0,
        metadata-uri: metadata-uri,
        proof-timestamp: proof-timestamp,
        updated-at: current-height
      }
    )
    (map-set did-to-hash caller did-hash)
    (var-set registry-nonce (+ current-nonce u1))
    (print { event: "voter-registered", did-hash: did-hash, caller: caller })
    (ok true)
  )
)

(define-public (update-metadata
    (did-hash (buff 32))
    (new-metadata (optional (string-ascii 256)))
  )
  (let (
    (record (unwrap! (map-get? voter-registry { did-hash: did-hash }) (err ERR-NOT-REGISTERED)))
    (caller tx-sender)
    (current-hash (map-get? did-to-hash caller))
  )
    (asserts! (is-eq (some did-hash) current-hash) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-eq (get status record) STATUS-ACTIVE) (err ERR-VOTER-BANNED))
    (asserts! (valid-metadata new-metadata) (err ERR-INVALID-METADATA))
    (map-set voter-registry
      { did-hash: did-hash }
      (merge record
        {
          metadata-uri: new-metadata,
          updated-at: block-height
        }
      )
    )
    (print { event: "metadata-updated", did-hash: did-hash })
    (ok true)
  )
)

(define-public (mark-voted
    (did-hash (buff 32))
    (election-id uint)
  )
  (let (
    (record (unwrap! (map-get? voter-registry { did-hash: did-hash }) (err ERR-NOT-REGISTERED)))
  )
    (asserts! (is-eq (get status record) STATUS-ACTIVE) (err ERR-VOTER-BANNED))
    (asserts! (< election-id (var-get max-elections)) (err ERR-ELECTION-BIT-OUT-OF-RANGE))
    (asserts! (not (has-voted-in-election did-hash election-id)) (err ERR-ALREADY-REGISTERED))
    (map-set voter-registry
      { did-hash: did-hash }
      (merge record
        {
          election-bits: (bit-or (get election-bits record) (bit-shl u1 election-id)),
          updated-at: block-height
        }
      )
    )
    (print { event: "vote-marked", did-hash: did-hash, election-id: election-id })
    (ok true)
  )
)

(define-public (ban-voter (did-hash (buff 32)))
  (let ((record (unwrap! (map-get? voter-registry { did-hash: did-hash }) (err ERR-NOT-REGISTERED))))
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (map-set voter-registry
      { did-hash: did-hash }
      (merge record { status: STATUS-BANNED, updated-at: block-height })
    )
    (print { event: "voter-banned", did-hash: did-hash })
    (ok true)
  )
)

(define-public (revoke-voter (did-hash (buff 32)))
  (let ((record (unwrap! (map-get? voter-registry { did-hash: did-hash }) (err ERR-NOT-REGISTERED))))
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (map-set voter-registry
      { did-hash: did-hash }
      (merge record { status: STATUS-REVOKED, updated-at: block-height })
    )
    (print { event: "voter-revoked", did-hash: did-hash })
    (ok true)
  )
)

(define-public (set-election-name (election-id uint) (name (string-ascii 64)))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (asserts! (< election-id (var-get max-elections)) (err ERR-ELECTION-BIT-OUT-OF-RANGE))
    (map-set election-names election-id name)
    (ok true)
  )
)

(define-public (transfer-ownership (new-owner principal))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (var-set contract-owner new-owner)
    (ok true)
  )
)