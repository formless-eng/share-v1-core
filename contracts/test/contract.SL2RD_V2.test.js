const {
  _PRIMARY_ACCOUNT_INDEX,
  normalizeAddress,
  findNode,
} = require("./helper");
const SHARE = artifacts.require("SHARE");
const SL2RD_V2 = artifacts.require("SL2RD_V2");
const PFAUnit = artifacts.require("PFAUnit");
const OperatorRegistry = artifacts.require("OperatorRegistry");
const MockERC20 = artifacts.require("MockERC20");
const ExecutionVault = artifacts.require("ExecutionVault");
const MockLiquidityPool = artifacts.require("MockLiquidityPool");
const CodeVerification = artifacts.require("CodeVerification");

contract("SL2RD_V2", (accounts) => {
  before(async () => {
    await (
      await OperatorRegistry.deployed()
    ).addVerifiedOperator(accounts[_PRIMARY_ACCOUNT_INDEX]);
  });

  specify("Contract initialization", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    await splitContract.initialize(
      "Unicorn Token",
      "UNICORN",
      10e6 /* totalShares */,
      10e3 /* totalPublicShares */,
      1000 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );
    assert.equal(await splitContract.name(), "Unicorn Token");
    assert.equal(await splitContract.symbol(), "UNICORN");
    assert.equal(await splitContract.totalSupply(), 10e6);
    assert.equal(await splitContract.paymentBatchSize(), 1000);
    assert.equal(await splitContract.decimals(), 0);
    assert.equal(await splitContract.totalPublicShares(), 10e3);
    assert.equal(await splitContract.countPublicSharesDistributed(), 0);
    assert.equal(await splitContract.totalSlots(), 10e6);
    assert.equal(await splitContract.totalCommunitySlots(), 10e3);
    assert.equal(await splitContract.countAllocatedCommunitySlots(), 0);
  });

  specify("Contract setters", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    await splitContract.initialize(
      "Unicorn Token",
      "UNICORN",
      10e6 /* totalShares */,
      10e6 /* totalPublicShares */,
      1000 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );
    await splitContract.setDecimals(18);
    await splitContract.setCodeVerificationEnabled(false);
    assert.equal(await splitContract.decimals(), 18);
    assert.equal(await splitContract._codeVerificationEnabled(), false);
  });

  specify(
    "Transferring shares dynamically increases shareholders list size",
    async () => {
      const shareContract = await SHARE.deployed();
      const splitContract = await SL2RD_V2.new();
      const operatorRegistry = await OperatorRegistry.deployed();
      await splitContract.initialize(
        "Unicorn Token",
        "UNICORN",
        10e6 /* totalShares */,
        10e6 /* totalPublicShares */,
        1000 /* batchSize */,
        accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
        shareContract.address,
        operatorRegistry.address,
        false /* testMode */,
        true /* codeVerificationEnabled */
      );
      for (let i = 0; i < 10; i++) {
        await splitContract.transfer(accounts[i], 1000, {
          from: accounts[_PRIMARY_ACCOUNT_INDEX],
        });
      }
      const shareholdersRootNodeId =
        await splitContract.shareholdersRootNodeId();
      const shareholdersRootNode = await splitContract.getShareholder(
        shareholdersRootNodeId
      );
      let node = shareholdersRootNode;
      let nodeCount = 1;
      while (node.next != "0x0000000000000000000000000000000000000000") {
        assert.equal(node.shareholderAddress, accounts[nodeCount - 1]);
        node = await splitContract.getShareholder(node.next);
        nodeCount += 1;
      }
      assert.equal(nodeCount, 10);
    }
  );

  specify(
    "Transferring shares dynamically decreases shareholders list size",
    async () => {
      const shareContract = await SHARE.deployed();
      const splitContract = await SL2RD_V2.new();
      const operatorRegistry = await OperatorRegistry.deployed();
      await splitContract.initialize(
        "Unicorn Token" /* name */,
        "UNICORN" /* symbol */,
        100 /* totalShares */,
        100 /* totalPublicShares */,
        1000 /* batchSize */,
        accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
        shareContract.address,
        operatorRegistry.address,
        true /* testMode */,
        true /* codeVerificationEnabled */
      );
      // Transfer 10 shares to each of 5 accounts, resulting
      // in 50 shares remaining in the balance of the contract
      // owner.
      for (let i = 0; i < 5; i++) {
        await splitContract.transfer(accounts[i], 10, {
          from: accounts[_PRIMARY_ACCOUNT_INDEX],
        });
      }
      assert.isNotNull(await findNode(splitContract, accounts[2]));
      assert.equal(
        +(await splitContract.balanceOf(accounts[2])).toString(),
        10
      );

      // Transfer all 10 shares from account 2 to account 1,
      // resulting in a removal of account 2 from the list
      await splitContract.transferFrom(accounts[2], accounts[1], 10, {
        from: accounts[_PRIMARY_ACCOUNT_INDEX],
      });
      assert.isNull(await findNode(splitContract, accounts[2]));
      assert.equal(+(await splitContract.balanceOf(accounts[2])).toString(), 0);
    }
  );

  specify("Payable with rotating recipient", async () => {
    const NUM_TRANSACTIONS = 50;
    const paymentBatchSize = 1;
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();

    try {
      await splitContract.initialize(
        "Unicorn Token",
        "UNICORN",
        50 /* totalShares */,
        50 /* totalPublicShares */,
        paymentBatchSize /* payment batch size */,
        accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
        shareContract.address,
        operatorRegistry.address,
        true /* testMode */,
        true /* codeVerificationEnabled */
      );
    } catch (error) {
      console.log(error);
      console.log(error.message);
      assert(false, "Initialization failed");
    }

    const usdc = await MockERC20.new();
    await splitContract.setERC20ContractAddress(usdc.address);

    const expectedShareholderPaymentsTable = new Array(NUM_TRANSACTIONS).fill(
      accounts[_PRIMARY_ACCOUNT_INDEX],
      0,
      NUM_TRANSACTIONS
    );
    const initialSharesPerHolder = 5;
    for (let i = 1; i < NUM_TRANSACTIONS / initialSharesPerHolder; i++) {
      await splitContract.transfer(accounts[i], initialSharesPerHolder, {
        from: accounts[_PRIMARY_ACCOUNT_INDEX],
      });
      expectedShareholderPaymentsTable.fill(
        accounts[i],
        i * initialSharesPerHolder,
        i * initialSharesPerHolder + initialSharesPerHolder
      );
    }
    console.log(expectedShareholderPaymentsTable);
    for (let i = 0; i < 10; i++) {
      console.log(
        `${accounts[i]} ${await splitContract.balanceOf(accounts[i])}`
      );
    }

    for (let i = 0; i < NUM_TRANSACTIONS; i += 1) {
      await usdc.transfer(splitContract.address, 1);
      await web3.eth
        .sendTransaction({
          to: splitContract.address,
          from: accounts[_PRIMARY_ACCOUNT_INDEX],
          gas: 200000,
        })
        .then(function (receipt) {
          console.log(receipt);
          splitContract
            .getPastEvents("Payment", {
              fromBlock: 0,
              toBlock: "latest",
            })
            .then((events) => {
              const mostRecentEvent = events[events.length - 1];
              console.log(mostRecentEvent);
              assert.equal(events.length, (i + 1) * paymentBatchSize);
              assert.equal(
                normalizeAddress(
                  mostRecentEvent.returnValues.recipient.toLowerCase()
                ),
                normalizeAddress(expectedShareholderPaymentsTable[i])
              );
              assert.equal(mostRecentEvent.returnValues.value, 1);
            });
        });
    }
  });

  specify(
    "Transferring public shares allowed up until allocation reached",
    async () => {
      const shareContract = await SHARE.deployed();
      const splitContract = await SL2RD_V2.new();
      const operatorRegistry = await OperatorRegistry.deployed();
      await splitContract.initialize(
        "Unicorn Token",
        "UNICORN",
        100 /* totalShares */,
        50 /* totalPublicShares */,
        1 /* batchSize */,
        accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
        shareContract.address,
        operatorRegistry.address,
        true /* testMode */,
        true /* codeVerificationEnabled */
      );
      await splitContract.transferPublicShares(accounts[1], 50, {
        from: accounts[_PRIMARY_ACCOUNT_INDEX],
      });
      assert.equal(await splitContract.balanceOf(accounts[1]), 50);

      try {
        await splitContract.transferPublicShares(accounts[1], 1, {
          from: accounts[_PRIMARY_ACCOUNT_INDEX],
        });
        assert(false, "transferPublicShares should have failed");
      } catch (error) {
        console.log(error.message);
        assert(error.message.includes("SHARE031"));
      }
    }
  );

  specify("Shareholder balances are updated correctly", async () => {
    const shareContract = await SHARE.deployed();
    const splitContract = await SL2RD_V2.new();
    const operatorRegistry = await OperatorRegistry.deployed();
    await splitContract.initialize(
      "Unicorn Token",
      "UNICORN",
      100 /* totalShares */,
      100 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      true /* testMode */,
      true /* codeVerificationEnabled */
    );
    await splitContract.transfer(accounts[1], 10, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });
    await splitContract.transfer(accounts[2], 5, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });
    await splitContract.transfer(accounts[3], 5, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });
    const balances = await splitContract.shareholderBalances(0, 4);
    assert.notStrictEqual(
      balances.map((object) => +object.balance),
      [80, 10, 5, 5]
    );
  });

  specify("Owner can reclaim PFA", async () => {
    const shareContract = await SHARE.deployed();
    await shareContract.setCodeVerificationEnabled(false);
    const splitContract = await SL2RD_V2.new();
    const operatorRegistry = await OperatorRegistry.deployed();
    await splitContract.initialize(
      "Unicorn Token",
      "UNICORN",
      100 /* totalShares */,
      100 /* totalPublicShares */,
      1 /* payment batch size */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );
    const pfa = await PFAUnit.new();
    await pfa.initialize(
      "/test/token/uri" /* tokenURI_ */,
      "1000000000" /* pricePerAccess_ */,
      300 /* grantTTL_ */,
      false /* supportsLicensing_ */,
      0 /* pricePerLicense_ */,
      shareContract.address /* shareContractAddress_ */
    );
    await pfa.transferOwnership(splitContract.address);
    assert.equal(splitContract.address, await pfa.owner());
    await splitContract.reclaim(pfa.address, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });
    assert.equal(accounts[_PRIMARY_ACCOUNT_INDEX], await pfa.owner());
  });

  specify(
    "Transfer reverts if liquidity pool contract not source code verified",
    async () => {
      const shareContract = await SHARE.new();
      await shareContract.setCodeVerificationEnabled(true);
      const splitContract = await SL2RD_V2.new();
      const operatorRegistry = await OperatorRegistry.deployed();
      const liquidityPool = await MockLiquidityPool.deployed();
      await splitContract.initialize(
        "Unicorn Token",
        "UNICORN",
        100 /* totalShares */,
        100 /* totalPublicShares */,
        1 /* batchSize */,
        accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
        shareContract.address,
        operatorRegistry.address,
        true /* testMode */,
        true /* codeVerificationEnabled */
      );
      try {
        await splitContract.transfer(liquidityPool.address, 10, {
          from: accounts[_PRIMARY_ACCOUNT_INDEX],
        });
        assert(false, "transfer should have failed");
      } catch (error) {
        console.log(error.message);
        assert(error.message.includes("SHARE007"));
      }
    }
  );

  specify(
    "Transfer succeeds after approving liquidity pool contract",
    async () => {
      const shareContract = await SHARE.new();
      await shareContract.setCodeVerificationEnabled(true);
      const splitContract = await SL2RD_V2.new();
      const operatorRegistry = await OperatorRegistry.deployed();
      const liquidityPool = await MockLiquidityPool.deployed();
      const verifier = await CodeVerification.deployed();
      await splitContract.initialize(
        "Unicorn Token",
        "UNICORN",
        100 /* totalShares */,
        100 /* totalPublicShares */,
        1 /* batchSize */,
        accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
        shareContract.address,
        operatorRegistry.address,
        true /* testMode */,
        true /* codeVerificationEnabled */
      );
      await splitContract.approveLiquidityPoolCodeHash(
        await verifier.readCodeHash(liquidityPool.address)
      );
      await splitContract.transfer(liquidityPool.address, 10, {
        from: accounts[_PRIMARY_ACCOUNT_INDEX],
      });
      assert.equal(await splitContract.balanceOf(liquidityPool.address), 10);
    }
  );

  specify("Approved liquidity pools are skipped during payouts", async () => {
    const liquidityPool = (await MockLiquidityPool.deployed()).address;
    const verifier = await CodeVerification.deployed();
    const codeHash = await verifier.readCodeHash(liquidityPool);
    const [primary, a1, a2, a3] = [
      accounts[_PRIMARY_ACCOUNT_INDEX],
      accounts[1],
      accounts[2],
      accounts[3],
    ];

    // Pool is funded before approval, at the tail of the list.
    const fundedFirst = await deployRotationFixture();
    await fundedFirst.transfer(liquidityPool, 4, { from: a1 });
    await fundedFirst.approveLiquidityPoolCodeHash(codeHash);
    await assertRecipients(fundedFirst, [
      primary, primary, primary, a2, a2, a2, primary,
    ]);

    // Pool is approved before funding, in the middle of the list.
    const approvedFirst = await deployRotationFixture();
    await approvedFirst.approveLiquidityPoolCodeHash(codeHash);
    await approvedFirst.transfer(liquidityPool, 3, { from: primary });
    await approvedFirst.transfer(a3, 2, { from: a1 });
    await assertRecipients(approvedFirst, [a1, a1, a2, a2, a2, a3, a3, a1]);

    // Payouts revert rather than paying the pool if it holds all shares.
    await approvedFirst.transfer(liquidityPool, 2, { from: a1 });
    await approvedFirst.transfer(liquidityPool, 3, { from: a2 });
    await approvedFirst.transfer(liquidityPool, 2, { from: a3 });
    try {
      await approvedFirst.send(0);
    } catch (error) {
      assert.include(error.message, "SHARE065");
      return;
    }
    assert.fail("Expected revert, but transaction succeeded.");
  });

  specify("Owner can set token name", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    const newName = "Updated Token Name";

    await splitContract.initialize(
      "Original Token",
      "ORIG",
      100 /* totalShares */,
      10 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );

    // Check initial name
    assert.equal(await splitContract.name(), "Original Token");

    // Set new name
    await splitContract.setName(newName, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });

    // Verify name was updated
    assert.equal(await splitContract.name(), newName, "Token name was not set correctly.");
  });

  specify("Non-owner cannot set token name", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    const newName = "Unauthorized Name";

    await splitContract.initialize(
      "Original Token",
      "ORIG",
      100 /* totalShares */,
      10 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );

    try {
      await splitContract.setName(newName, {
        from: accounts[1],
      });
      assert.fail("Expected revert, but transaction succeeded.");
    } catch (error) {
      assert(
        error.message.includes("caller is not the owner"),
        "Expected revert with 'caller is not the owner', but got: " + error.message
      );
    }
  });

  specify("Owner can set token symbol", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    const newSymbol = "NEWSYM";

    await splitContract.initialize(
      "Original Token",
      "ORIG",
      100 /* totalShares */,
      10 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );

    // Check initial symbol
    assert.equal(await splitContract.symbol(), "ORIG");

    // Set new symbol
    await splitContract.setSymbol(newSymbol, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });

    // Verify symbol was updated
    assert.equal(await splitContract.symbol(), newSymbol, "Token symbol was not set correctly.");
  });

  specify("Non-owner cannot set token symbol", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    const newSymbol = "HACK";

    await splitContract.initialize(
      "Original Token",
      "ORIG",
      100 /* totalShares */,
      10 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );

    try {
      await splitContract.setSymbol(newSymbol, {
        from: accounts[1],
      });
      assert.fail("Expected revert, but transaction succeeded.");
    } catch (error) {
      assert(
        error.message.includes("caller is not the owner"),
        "Expected revert with 'caller is not the owner', but got: " + error.message
      );
    }
  });

  specify("Owner can set contract URI and retrieve it", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    const contractURI = "https://api.example.com/contract-metadata";

    await splitContract.initialize(
      "Original Token",
      "ORIG",
      100 /* totalShares */,
      10 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );

    // Set contract URI
    await splitContract.setContractURI(contractURI, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });

    // Verify contract URI was set
    assert.equal(
      await splitContract.contractURI(),
      contractURI,
      "Contract URI was not set correctly."
    );
  });

  specify("contractURI returns empty string when not set", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();

    await splitContract.initialize(
      "Original Token",
      "ORIG",
      100 /* totalShares */,
      10 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );

    // Get contract URI without setting it
    const contractURI = await splitContract.contractURI();
    assert.equal(contractURI, "", "Contract URI should be empty when not set.");
  });

  specify("Non-owner cannot set contract URI", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    const contractURI = "https://malicious.com/";

    await splitContract.initialize(
      "Original Token",
      "ORIG",
      100 /* totalShares */,
      10 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      false /* testMode */,
      true /* codeVerificationEnabled */
    );

    try {
      await splitContract.setContractURI(contractURI, {
        from: accounts[1],
      });
      assert.fail("Expected revert, but transaction succeeded.");
    } catch (error) {
      assert(
        error.message.includes("caller is not the owner"),
        "Expected revert with 'caller is not the owner', but got: " + error.message
      );
    }
  });
  // Deploys a 10-share split with batch size 1 and distributes shares as
  // primary: 3, accounts[1]: 4, accounts[2]: 3 (list order: primary, 1, 2).
  async function deployRotationFixture() {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    const splitContract = await SL2RD_V2.new();
    await splitContract.initialize(
      "Unicorn Token",
      "UNICORN",
      10 /* totalShares */,
      10 /* totalPublicShares */,
      1 /* batchSize */,
      accounts[_PRIMARY_ACCOUNT_INDEX] /* primaryShareholderAddress */,
      shareContract.address,
      operatorRegistry.address,
      true /* testMode */,
      false /* codeVerificationEnabled */
    );
    await splitContract.setERC20ContractAddress((await MockERC20.new()).address);
    await splitContract.transfer(accounts[1], 4, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });
    await splitContract.transfer(accounts[2], 3, {
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
    });
    return splitContract;
  }

  // Sends a single 1 wei payment and returns the recipient address.
  async function payAndGetRecipient(splitContract) {
    const usdc = await MockERC20.at(
      await splitContract.getERC20ContractAddress()
    );
    await usdc.transfer(splitContract.address, 1);
    const receipt = await web3.eth.sendTransaction({
      to: splitContract.address,
      from: accounts[_PRIMARY_ACCOUNT_INDEX],
      gas: 200000,
    });
    const events = await splitContract.getPastEvents("Payment", {
      fromBlock: receipt.blockNumber,
      toBlock: receipt.blockNumber,
    });
    assert.equal(events.length, 1);
    return normalizeAddress(events[0].returnValues.recipient);
  }

  async function assertRecipients(splitContract, expected) {
    for (const address of expected) {
      assert.equal(
        await payAndGetRecipient(splitContract),
        normalizeAddress(address)
      );
    }
  }

  specify(
    "Rotation advances past shareholder who partially sells mid-turn",
    async () => {
      const splitContract = await deployRotationFixture();
      const [primary, a1, a2, a3] = [
        accounts[_PRIMARY_ACCOUNT_INDEX],
        accounts[1],
        accounts[2],
        accounts[3],
      ];
      // primary's turn (3 payments), then 2 of accounts[1]'s 4 payments.
      await assertRecipients(splitContract, [primary, primary, primary, a1, a1]);
      // accounts[1] sells 3 of 4 shares mid-turn: balance (1) is now below
      // the payment count (2) for the current turn.
      await splitContract.transfer(a3, 3, { from: a1 });
      // Pointer must move on rather than paying accounts[1] indefinitely.
      await assertRecipients(splitContract, [a2, a2, a2]);
      // Next cycle reflects the new balances.
      await assertRecipients(splitContract, [
        a3, a3, a3, primary, primary, primary, a1,
      ]);
    }
  );

  specify(
    "Rotation advances past shareholder who sells all shares mid-turn",
    async () => {
      const splitContract = await deployRotationFixture();
      const [primary, a1, a2, a3] = [
        accounts[_PRIMARY_ACCOUNT_INDEX],
        accounts[1],
        accounts[2],
        accounts[3],
      ];
      await assertRecipients(splitContract, [primary, primary, primary, a1, a1]);
      // accounts[1] sells all shares mid-turn and is removed from the list.
      await splitContract.transfer(a3, 4, { from: a1 });
      assert.equal(+(await splitContract.balanceOf(a1)), 0);
      // No further payments may go to accounts[1].
      await assertRecipients(splitContract, [a2, a2, a2, a3, a3, a3, a3]);
      await assertRecipients(splitContract, [primary, primary, primary, a2]);
    }
  );

  specify(
    "Rotation wraps to root when last shareholder sells all shares mid-turn",
    async () => {
      const splitContract = await deployRotationFixture();
      const [primary, a1, a2] = [
        accounts[_PRIMARY_ACCOUNT_INDEX],
        accounts[1],
        accounts[2],
      ];
      await assertRecipients(splitContract, [
        primary, primary, primary, a1, a1, a1, a1, a2,
      ]);
      // accounts[2] (the current selection, and the tail of the list) sells
      // everything to an existing holder, so no node is appended after it.
      await splitContract.transfer(primary, 3, { from: a2 });
      // Pointer wraps to the root; primary now holds 6 shares.
      await assertRecipients(splitContract, [
        primary, primary, primary, primary, primary, primary, a1,
      ]);
    }
  );

  specify("Zero-value transfers do not modify the shareholders list", async () => {
    const splitContract = await deployRotationFixture();
    const [primary, a1, a2, a3, a4] = [
      accounts[_PRIMARY_ACCOUNT_INDEX],
      accounts[1],
      accounts[2],
      accounts[3],
      accounts[4],
    ];
    // Sent by a non-shareholder.
    await splitContract.transfer(a1, 0, { from: a3 });
    await splitContract.transferFrom(a3, a1, 0, { from: a4 });
    // Sent to a non-shareholder.
    await splitContract.transfer(a3, 0, { from: a1 });
    await splitContract.transferFrom(a1, a3, 0, { from: a4 });

    assert.equal(+(await splitContract.countShareholders()), 3);
    assert.equal(await splitContract.shareholdersRootNodeId(), primary);
    for (let i = 0; i < 2; i++) {
      await assertRecipients(splitContract, [
        primary, primary, primary, a1, a1, a1, a1, a2, a2, a2,
      ]);
    }
  });

  async function assertReverts(promise, code) {
    try {
      await promise;
    } catch (error) {
      assert.include(error.message, code);
      return;
    }
    assert.fail("Expected revert, but transaction succeeded.");
  }

  specify("Failed payments are skipped and roll over", async () => {
    const splitContract = await deployRotationFixture();
    const [primary, a1, a2] = [
      accounts[_PRIMARY_ACCOUNT_INDEX],
      accounts[1],
      accounts[2],
    ];
    const usdc = await MockERC20.at(
      await splitContract.getERC20ContractAddress()
    );
    await usdc.setBlocked(a1, true);
    await assertRecipients(splitContract, [primary, primary, primary]);
    for (let i = 0; i < 4; i++) {
      await usdc.transfer(splitContract.address, 1);
      await splitContract.send(0);
    }
    assert.equal(+(await usdc.balanceOf(splitContract.address)), 4);
    await assertRecipients(splitContract, [a2]);
    assert.equal(+(await usdc.balanceOf(a1)), 0);
    assert.equal(+(await usdc.balanceOf(a2)), 5);
    assert.equal(+(await usdc.balanceOf(splitContract.address)), 0);
  });

  specify("Payouts require USDC and reject ETH", async () => {
    await assertReverts((await deployRotationFixture()).send(1), "SHARE067");
  });

  specify("Initialization rejects invalid share configuration", async () => {
    const shareContract = await SHARE.deployed();
    const operatorRegistry = await OperatorRegistry.deployed();
    for (const [publicShares, batchSize] of [[100, 0], [101, 1]]) {
      const splitContract = await SL2RD_V2.new();
      await assertReverts(
        splitContract.initialize(
          "Unicorn Token",
          "UNICORN",
          100 /* totalShares */,
          publicShares,
          batchSize,
          accounts[_PRIMARY_ACCOUNT_INDEX],
          shareContract.address,
          operatorRegistry.address,
          false /* testMode */,
          false /* codeVerificationEnabled */
        ),
        "SHARE066"
      );
    }
  });

  specify("Operators can only transfer public shares", async () => {
    const splitContract = await deployRotationFixture();
    const operatorRegistry = await OperatorRegistry.deployed();
    const operator = accounts[5];
    await operatorRegistry.addVerifiedOperator(operator);
    await splitContract.transferPublicShares(accounts[3], 1, { from: operator });
    assert.equal(+(await splitContract.balanceOf(accounts[3])), 1);
    await assertReverts(
      splitContract.transferFrom(
        accounts[_PRIMARY_ACCOUNT_INDEX],
        accounts[3],
        1,
        { from: operator }
      ),
      "ERC20: insufficient allowance"
    );
  });

  specify("Only operators can initiate payouts", async () => {
    const splitContract = await deployRotationFixture();
    await assertReverts(
      splitContract.send(0, { from: accounts[1] }),
      "SHARE030"
    );
    await assertRecipients(splitContract, [accounts[_PRIMARY_ACCOUNT_INDEX]]);
  });

  specify("Operator payouts succeed through ExecutionVault", async () => {
    const [primary, operator] = [accounts[_PRIMARY_ACCOUNT_INDEX], accounts[6]];
    const operatorRegistry = await OperatorRegistry.deployed();
    await operatorRegistry.addVerifiedOperator(operator);
    const shareContract = await SHARE.new();
    await shareContract.setCodeVerificationEnabled(false);
    const splitContract = await deployRotationFixture();
    const usdc = await MockERC20.at(
      await splitContract.getERC20ContractAddress()
    );
    await shareContract.setERC20ContractAddress(usdc.address);
    const pfa = await PFAUnit.new();
    await pfa.initialize("/test/token/uri", 100, 300, false, 0, shareContract.address);
    await pfa.setERC20ContractAddress(usdc.address);
    await pfa.transferOwnership(splitContract.address);
    const vault = await ExecutionVault.new();
    await vault.initialize(operatorRegistry.address, usdc.address);
    const price = await shareContract.grossPricePerAccess(pfa.address, 0);
    await usdc.transfer(vault.address, price);
    const before = await usdc.balanceOf(primary);
    await vault.accessWithApproval(
      shareContract.address, pfa.address, 0, operator, price, { from: operator }
    );
    assert.equal((await usdc.balanceOf(primary)).sub(before).toString(), "100");

    // Purchases that are not initiated by an operator revert.
    const buyer = accounts[7];
    await usdc.transfer(buyer, price);
    await usdc.approve(shareContract.address, price, { from: buyer });
    await assertReverts(
      shareContract.access(pfa.address, 0, buyer, { from: buyer }),
      "SHARE046"
    );
    assert.equal(+(await usdc.balanceOf(buyer)), +price);
  });

  specify("Shares moved between wallets are paid once per round", async () => {
    const [primary, a1, a2, a3, a4] = accounts;
    const firstRound = [primary, primary, primary, a1, a1, a1, a1, a2, a2, a2];

    // The tail shareholder moves to new wallets after being paid.
    const newWallets = await deployRotationFixture();
    await assertRecipients(newWallets, firstRound);
    await newWallets.transfer(a3, 3, { from: a2 });
    await assertRecipients(newWallets, [a3, a3, a3]);
    await newWallets.transfer(a4, 3, { from: a3 });
    await assertRecipients(newWallets, [
      primary, primary, primary, a1, a1, a1, a1, a4, a4, a4,
    ]);

    // A paid shareholder moves shares to an existing, unpaid wallet.
    const existingWallet = await deployRotationFixture();
    await assertRecipients(existingWallet, firstRound.slice(0, 7));
    await existingWallet.transfer(a2, 3, { from: a1 });
    await assertRecipients(existingWallet, [
      a2, a2, a2, primary, primary, primary, a1, a2, a2, a2, a2, a2, a2,
    ]);
  });

  specify("Random transfers never pay a share twice per round", async () => {
    const splitContract = await deployRotationFixture();
    const wallets = accounts.slice(0, 6);
    let seed = 7;
    const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    let round = -1;
    let entitled;
    let paid;
    for (let i = 0; i < 150; i++) {
      const recipient = await payAndGetRecipient(splitContract);
      const currentRound = +(await splitContract._payoutRound());
      if (currentRound !== round) {
        round = currentRound;
        entitled = {};
        paid = {};
        for (const wallet of wallets) {
          entitled[normalizeAddress(wallet)] = +(await splitContract.balanceOf(
            wallet
          ));
        }
      }
      paid[recipient] = (paid[recipient] || 0) + 1;
      assert.isAtMost(paid[recipient], entitled[recipient]);

      const [from, to] = [wallets[random(6)], wallets[random(6)]];
      const balance = +(await splitContract.balanceOf(from));
      if (from !== to && balance) {
        await splitContract.transfer(to, 1 + random(balance), { from });
      }
    }
    assert.isAbove(round, 10);
  });
});
