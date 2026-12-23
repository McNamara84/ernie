<?php

declare(strict_types=1);

namespace Tests\Fixtures\BackgroundJobs;

use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Mail\Mailable;

class ProbeMail extends Mailable implements ShouldQueue
{
    public function build(): self
    {
        return $this->subject('Confidential subject')->html('<p>Confidential body</p>');
    }
}
