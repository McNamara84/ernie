<?php

declare(strict_types=1);

namespace Tests\Fixtures\BackgroundJobs;

use Illuminate\Contracts\Queue\ShouldBeEncrypted;

class EncryptedProbeJob extends ProbeJob implements ShouldBeEncrypted {}
